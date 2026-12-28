# Example: how the pictures were taken out of the log. Adjust the paths under /home/claude/work.
R=repos/yusukekitazo/aerogu-battery-android; H=$(git rev-parse HEAD); sleep 200
for i in $(seq 1 36); do r=$(gh api "$R/actions/runs?head_sha=$H" --jq '.workflow_runs[]|select(.name=="Emulator check")|"\(.id) \(.status) \(.conclusion)"'); case "$r" in *completed*) break;; esac; sleep 12; done; echo $r
J=$(gh api $R/actions/runs/${r%% *}/jobs --jq '.jobs[0].id'); gh api $R/actions/jobs/$J/logs | sed 's/^[^ ]* //' > /home/claude/work/emu.log
cd /home/claude/work; python3 - <<'P'
import re,base64
for l in open('emu.log'):
    m=re.match(r'IMG (\w+) (\S+)',l)
    if m: open('emu_%s.jpg'%m[1],'wb').write(base64.b64decode(m[2]))
P
grep -n 'KERNEL==' emu.log | tail -1; grep -vE '^IMG|^##\[|\[36' emu.log | sed -n '/Success/,$p' | cut -c1-260 | head -70
