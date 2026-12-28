"""Runs the real aerogu-ble against fake_bluez.py on a private bus. Linux only. Needs: dbus-daemon, pip install dbus-fast"""
import base64, json, os, queue, subprocess, sys, tempfile, threading, time
H = os.path.dirname(os.path.abspath(__file__)); EXE = os.path.join(H, "..", "ble", "target", "release", "aerogu-ble")
conf = tempfile.NamedTemporaryFile("w", suffix=".conf", delete=False)
conf.write('<busconfig><type>system</type><listen>unix:tmpdir=/tmp</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>'); conf.close()
bus = subprocess.Popen(["dbus-daemon", "--config-file", conf.name, "--print-address", "--nofork"], stdout=subprocess.PIPE, text=True)
env = dict(os.environ, DBUS_SYSTEM_BUS_ADDRESS=bus.stdout.readline().strip())
def start(args):
    p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env, bufsize=1); p.q = queue.Queue()
    threading.Thread(target=lambda: [p.q.put(l.strip()) for l in p.stdout], daemon=True).start(); return p
kb = start([sys.executable, os.path.join(H, "fake_bluez.py")]); assert kb.q.get(timeout=10) == "ready"
app = start([EXE])
def do(**m): app.stdin.write(json.dumps(m) + "\n")
def wait(want, seconds=8):
    end = time.time() + seconds; seen = []
    while time.time() < end:
        try: m = json.loads(app.q.get(timeout=max(.01, end - time.time())))
        except queue.Empty: break
        seen.append(m)
        if want(m): return m
    raise SystemExit(f"NG: nothing fitting in {seen}")
bad = 0
def check(name, ok, *more):
    global bad; bad += not ok; print("ok  " if ok else "NG  ", name, *([] if ok else more))
# In any order: the description tells the halves apart.
order = lambda m: sorted(m["readings"], key=lambda r: r["description"] or "")
levels = lambda m: m.get("event") == "battery" and [(r["description"], r["percent"]) for r in order(m)]
try:
    do(id=1, do="list"); m = wait(lambda m: m.get("id") == 1); check("lists the connected keyboard", m["on"] and [d["name"] for d in m["devices"]] == ["Aerogu34"], m)
    d = m["devices"][0]["id"]
    do(do="follow", device=d); m = wait(levels); check("reads both halves at once", levels(m) == [(None, 83), ("Peripheral 0", 84)], m); check("knows which half has a description", [r["described"] for r in order(m)] == [False, True])
    time.sleep(.5); kb.stdin.write("battery 1 71\n"); m = wait(levels); check("hears a new value", levels(m) == [(None, 83), ("Peripheral 0", 71)], m)
    kb.stdin.write("battery 0 255\nbattery 0 60\n"); m = wait(levels); check("ignores an impossible value", levels(m)[0] == (None, 60), m)
    do(do="open", device=d); wait(lambda m: m.get("event") == "open"); check("opens Studio while following", True)
    sent = bytes(range(150)); do(do="write", data=base64.b64encode(sent).decode()); got = b""; written = 0
    while len(got) < 150 or not written:
        m = wait(lambda m: m.get("event") in ("data", "written")); got += base64.b64decode(m.get("data", "")); written += m["event"] == "written"
    check("sends in pieces and gets every byte back", got == sent and written == 1)
    sizes = []
    while not kb.q.empty(): sizes.append(kb.q.get())
    check("no piece is larger than the connection allows", len(sizes) > 1 and all(int(x.split()[1]) <= 62 for x in sizes), sizes)
    do(do="close"); do(do="open", device=d); wait(lambda m: m.get("event") == "open"); do(do="write", data="AQID"); m = wait(lambda m: m.get("event") == "data"); check("opens again right after closing", m["data"] == "AQID", m)
    kb.stdin.write("leave\n"); ends = {json.dumps(wait(lambda m: m.get("event") == "closed" or m.get("error"))) for _ in range(2)}
    check("tells both that it left", any("closed" in e for e in ends) and any("battery" in e for e in ends), ends)
    do(do="write", data="AQID"); m = wait(lambda m: m.get("event") == "closed"); check("a write after that is refused", True)
    do(do="open", device=d); m = wait(lambda m: m.get("event") == "closed"); check("cannot open while away", "つながっていません" in m["message"], m)
    kb.stdin.write("come\n"); m = wait(lambda m: levels(m)); check("reads by itself when it is back", len(levels(m)) == 2, m)
    do(do="follow", device=d); m = wait(levels, 2); check("reads at once when asked", len(levels(m)) == 2)
    check("never cuts the system's own connection", all("DISCONNECT" != x for x in list(kb.q.queue)))
    app.stdin.close(); check("ends with the app", app.wait(timeout=5) == 0)
finally:
    for p in (app, kb, bus): p.kill()
sys.exit(bad > 0)
