//! Bluetooth for the desktop app: battery values and ZMK Studio's messages of a keyboard
//! that the computer already uses. One JSON object per line, requests on stdin, answers on
//! stdout; it ends with its stdin. What the bytes mean is decided in ../src and studio/src.
//!
//! - It never scans, pairs or wakes a keyboard: only what the system says is connected.
//! - Battery values are only read. Writing happens to Studio's own characteristic alone,
//!   with bytes that studio/src/guard.ts has let through.

use std::sync::Arc;
use std::time::Duration;

use base64::{Engine, prelude::BASE64_STANDARD};
use bluest::{Adapter, Characteristic, Device, Uuid};
use futures_util::{StreamExt, stream::SelectAll};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{Notify, OnceCell, mpsc};
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep, sleep_until, timeout};

const fn uuid16(short: u32) -> Uuid {
    Uuid::from_u128(((short as u128) << 96) | 0x0000_0000_0000_1000_8000_0080_5f9b_34fb)
}
const BATTERY: Uuid = uuid16(0x180f);
const LEVEL: Uuid = uuid16(0x2a19);
const DESCRIPTION: Uuid = uuid16(0x2901);
const STUDIO: Uuid = Uuid::from_u128(0x00000000_0196_6107_c967_c5cfb1c2482a);
const RPC: Uuid = Uuid::from_u128(0x00000001_0196_6107_c967_c5cfb1c2482a);

const PASS: Duration = Duration::from_secs(20);
const AGAIN: Duration = Duration::from_secs(60);
const LOOK: Duration = Duration::from_secs(3);
const WRITE: Duration = Duration::from_secs(10);

/// Known to the screens (Android says the same).
const ABSENT: &str = "未接続";
const OFF: &str = "Bluetoothがオフか、使用が許可されていません";

fn say(message: Value) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{message}");
    let _ = out.flush();
}

async fn within<T>(limit: Duration, work: impl Future<Output = bluest::Result<T>>) -> Result<T, String> {
    match timeout(limit, work).await {
        Ok(Ok(done)) => Ok(done),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("時間切れ".into()),
    }
}

/// One for the whole run: dropping it would cut every connection.
static ADAPTER: OnceCell<Adapter> = OnceCell::const_new();

async fn adapter() -> Result<&'static Adapter, String> {
    let adapter = ADAPTER.get_or_try_init(Adapter::default).await.map_err(|_| OFF.to_string())?;
    // Right after the start a Mac needs a moment to know its own state.
    if !matches!(adapter.is_available().await, Ok(true)) {
        within(Duration::from_secs(2), adapter.wait_available()).await.map_err(|_| OFF.to_string())?;
    }
    Ok(adapter)
}

async fn connected(adapter: &Adapter) -> Result<Vec<Device>, String> {
    // Asking Windows for services here would start a search and take seconds.
    #[cfg(windows)]
    let found = adapter.connected_devices();
    #[cfg(not(windows))]
    let found = adapter.connected_devices_with_services(&[BATTERY, STUDIO]);
    within(Duration::from_secs(10), found).await
}

/// Whether it could be a keyboard of ours. Already known on systems that filter by service.
async fn useful(device: &Device) -> bool {
    !cfg!(windows)
        || within(Duration::from_secs(5), device.services())
            .await
            .is_ok_and(|all| all.iter().any(|s| [BATTERY, STUDIO].contains(&s.uuid())))
}

async fn list() -> Result<Value, String> {
    let found = connected(adapter().await?).await?;
    let checked = futures_util::future::join_all(found.iter().map(useful)).await;
    let mut devices = Vec::new();
    for (device, _) in found.iter().zip(checked).filter(|(_, ok)| *ok) {
        let id = device.id().to_string();
        let name = device.name_async().await.unwrap_or_else(|_| id.clone());
        devices.push(json!({ "id": id, "name": name }));
    }
    Ok(Value::Array(devices))
}

/// The keyboard, ready for questions. The system's own connection is shared, not replaced.
async fn reach(id: &str) -> Result<Device, String> {
    let adapter = adapter().await?;
    let device = connected(adapter).await?.into_iter().find(|d| d.id().to_string() == id).ok_or(ABSENT)?;
    within(Duration::from_secs(10), adapter.connect_device(&device)).await?;
    Ok(device)
}

struct Level {
    characteristic: Characteristic,
    described: bool,
    description: Option<String>,
}

/// What one half said: whether it has a description, that text, and its percentage.
type Reading = (bool, Option<String>, Option<u8>);

fn percent(value: &[u8]) -> Option<u8> {
    value.first().copied().filter(|p| *p <= 100)
}

/// A split keyboard has one Battery Service per half: all of them, in their order.
async fn levels(device: &Device) -> Result<Vec<Level>, String> {
    let mut found = Vec::new();
    // What the system remembers first; asking the keyboard only when that has no battery.
    for fresh in [false, true] {
        let services = if fresh { device.discover_services().await } else { device.services().await };
        for service in services.map_err(|e| e.to_string())?.iter().filter(|s| s.uuid() == BATTERY) {
            for characteristic in service.characteristics().await.map_err(|e| e.to_string())? {
                if characteristic.uuid() != LEVEL {
                    continue;
                }
                let note = characteristic
                    .descriptors()
                    .await
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .find(|d| d.uuid() == DESCRIPTION);
                let mut description = None;
                if let Some(note) = &note
                    && let Ok(text) = note.read().await
                {
                    description = Some(String::from_utf8_lossy(&text).trim_matches(['\0', ' ']).to_string());
                }
                found.push(Level { characteristic, described: note.is_some(), description });
            }
        }
        if !found.is_empty() {
            return Ok(found);
        }
    }
    Err("Battery Levelがありません".into())
}

fn tell(id: &str, levels: &[Reading], error: Option<&str>) {
    let readings: Vec<Value> = levels
        .iter()
        .map(|(described, description, percent)| {
            json!({ "described": described, "description": description, "percent": percent })
        })
        .collect();
    say(json!({ "event": "battery", "device": id, "readings": readings, "error": error }));
}

/// Reads, then listens, until the connection ends. The error says why it ended.
async fn follow_once(id: &str, again: &Notify) -> String {
    let device = match reach(id).await {
        Ok(device) => device,
        Err(e) => return e,
    };
    let levels = match timeout(PASS, levels(&device)).await {
        Ok(Ok(levels)) => levels,
        Ok(Err(e)) => return e,
        Err(_) => return "時間切れ".into(),
    };
    let mut state: Vec<Reading> = levels.iter().map(|l| (l.described, l.description.clone(), None)).collect();

    let mut news = SelectAll::new();
    let mut due = Instant::now();
    let mut check = Instant::now() + LOOK;
    let mut listening = false;
    loop {
        tokio::select! {
            Some(item) = news.next() => {
                let (n, value): (usize, bluest::Result<Vec<u8>>) = item;
                match value {
                    Ok(value) => if let Some(p) = percent(&value) { state[n].2 = Some(p); tell(id, &state, None); },
                    Err(_) => return ABSENT.into(),
                }
                continue;
            }
            // Not every system tells when a keyboard leaves.
            _ = sleep_until(check) => {
                if !device.is_connected().await { return ABSENT.into(); }
                check = Instant::now() + LOOK;
                continue;
            }
            _ = again.notified() => {}
            _ = sleep_until(due) => {}
        }
        // Everything once more: at the start, every minute, and when asked.
        for (n, level) in levels.iter().enumerate() {
            state[n].2 = match timeout(PASS, level.characteristic.read()).await {
                Ok(Ok(value)) => percent(&value),
                Ok(Err(_)) if device.is_connected().await => None,
                Ok(Err(_)) => return ABSENT.into(),
                Err(_) => return "時間切れ".into(),
            };
        }
        tell(id, &state, None);
        if !listening {
            listening = true;
            for (n, level) in levels.iter().enumerate() {
                // Without it the reading every minute remains.
                if let Ok(stream) = within(WRITE, level.characteristic.notify()).await {
                    news.push(Box::pin(stream.map(move |value| (n, value))));
                }
            }
        }
        due = Instant::now() + AGAIN;
    }
}

async fn follow(id: String, again: Arc<Notify>) {
    loop {
        let error = follow_once(&id, &again).await;
        tell(&id, &[], Some(&error));
        tokio::select! { _ = sleep(LOOK) => {} _ = again.notified() => {} }
    }
}

fn closed(message: &str) {
    say(json!({ "event": "closed", "message": message }));
}

async fn studio(id: String, mut requests: mpsc::UnboundedReceiver<Vec<u8>>) -> Result<(), String> {
    let device = reach(&id)
        .await
        .map_err(|e| if e == ABSENT { "キーボードがつながっていません".into() } else { e })?;
    let limit = Duration::from_secs(15);
    let mut rpc = None;
    for fresh in [false, true] {
        let services = if fresh {
            within(limit, device.discover_services()).await?
        } else {
            within(limit, device.services()).await?
        };
        if let Some(service) = services.iter().find(|s| s.uuid() == STUDIO) {
            rpc = within(limit, service.characteristics()).await?.into_iter().find(|c| c.uuid() == RPC);
        }
        if rpc.is_some() {
            break;
        }
    }
    let rpc = rpc.ok_or("このキーボードのFWはStudioに対応していません")?;
    let mut answers =
        within(limit, rpc.notify()).await.map_err(|e| format!("Studioの受信を始められませんでした ({e})"))?;
    // 20 bytes always fit; 244 is what the phone uses.
    let size = rpc.max_write_len_async().await.unwrap_or(20).clamp(20, 244);
    say(json!({ "event": "open" }));

    let listen = async {
        while let Some(value) = answers.next().await {
            match value {
                Ok(bytes) => say(json!({ "event": "data", "data": BASE64_STANDARD.encode(bytes) })),
                Err(_) => break,
            }
        }
    };
    let send = async {
        while let Some(bytes) = requests.recv().await {
            for part in bytes.chunks(size) {
                within(WRITE, rpc.write(part)).await.map_err(|e| format!("キーボードに送れませんでした ({e})"))?;
            }
            say(json!({ "event": "written" }));
        }
        Ok::<(), String>(())
    };
    let watch = async {
        while device.is_connected().await {
            sleep(Duration::from_secs(1)).await;
        }
    };
    tokio::select! {
        _ = listen => Err("Bluetooth接続が切れました".into()),
        done = send => done,
        _ = watch => Err("Bluetooth接続が切れました".into()),
    }
}

#[derive(Default)]
struct Work {
    following: Option<(String, Arc<Notify>, JoinHandle<()>)>,
    talking: Option<(mpsc::UnboundedSender<Vec<u8>>, JoinHandle<()>)>,
}

impl Work {
    fn hang_up(&mut self) {
        if let Some((_, task)) = self.talking.take() {
            task.abort();
        }
    }

    fn request(&mut self, m: &Value) {
        let text = |key: &str| m[key].as_str().unwrap_or_default().to_string();
        match m["do"].as_str().unwrap_or_default() {
            "list" => {
                let id = m["id"].clone();
                tokio::spawn(async move {
                    say(match list().await {
                        Ok(devices) => json!({ "id": id, "on": true, "devices": devices }),
                        Err(e) => json!({ "id": id, "on": e != OFF, "devices": [], "error": e }),
                    });
                });
            }
            // An empty device ends it. The same one again means: read now.
            "follow" => {
                let device = text("device");
                if let Some((now, again, task)) = &self.following {
                    if *now == device {
                        return again.notify_one();
                    }
                    task.abort();
                }
                self.following = (!device.is_empty()).then(|| {
                    let again = Arc::new(Notify::new());
                    (device.clone(), again.clone(), tokio::spawn(follow(device, again)))
                });
            }
            "open" => {
                self.hang_up();
                let (sender, receiver) = mpsc::unbounded_channel();
                let device = text("device");
                let task = tokio::spawn(async move {
                    if let Err(e) = studio(device, receiver).await {
                        closed(&e);
                    }
                });
                self.talking = Some((sender, task));
            }
            "write" => {
                let sent = BASE64_STANDARD
                    .decode(text("data"))
                    .ok()
                    .is_some_and(|bytes| self.talking.as_ref().is_some_and(|(to, _)| to.send(bytes).is_ok()));
                if !sent {
                    closed("Bluetooth接続が切れました");
                }
            }
            "close" => self.hang_up(),
            _ => {}
        }
    }
}

#[tokio::main]
async fn main() {
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    let mut work = Work::default();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Ok(message) = serde_json::from_str::<Value>(&line) {
            work.request(&message);
        }
    }
    // The app is gone. Not waiting for calls into the system that never return.
    std::process::exit(0);
}
