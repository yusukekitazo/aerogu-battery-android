"""A serial port that is not there: prints its path, then passes bytes between it and stdin/stdout.
What goes in from the test goes out of the port and the other way round."""
import os, pty, selectors, sys, termios, tty
master, slave = pty.openpty(); tty.setraw(slave)
name = os.ttyname(slave); print(name, flush=True)
s = selectors.DefaultSelector(); s.register(master, 1); s.register(0, 1)
while True:
    for key, _ in s.select():
        data = os.read(key.fd, 65536)
        if key.fd == 0 and not data: sys.exit()
        fd = 1 if key.fd == master else master
        while data: data = data[os.write(fd, data):]
