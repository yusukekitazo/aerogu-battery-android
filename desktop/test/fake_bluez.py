"""A pretended Bluetooth service with one split keyboard, to run aerogu-ble on Linux without any radio.
Commands on stdin: "battery <0|1> <percent>", "leave", "come". Prints "ready" once it can be asked."""
import asyncio, sys
from dbus_fast import Variant, BusType, NameFlag
from dbus_fast.aio import MessageBus
from dbus_fast.constants import PropertyAccess
from dbus_fast.service import ServiceInterface, dbus_method as method, dbus_property as prop

B = "-0000-1000-8000-00805f9b34fb"; R = PropertyAccess.READ
A = "/org/bluez/hci0"; D = A + "/dev_AA_BB_CC_DD_EE_01"
LOG = []

class Adapter(ServiceInterface):
    def __init__(s): super().__init__("org.bluez.Adapter1")
    @prop(R)
    def Powered(self) -> "b": return True
    @prop(R)
    def Address(self) -> "s": return "00:11:22:33:44:55"
    @prop(R)
    def AddressType(self) -> "s": return "public"
    @prop(R)
    def Name(self) -> "s": return "pc"
    @prop(R)
    def Alias(self) -> "s": return "pc"

class Device(ServiceInterface):
    def __init__(s): super().__init__("org.bluez.Device1"); s.on = True
    @prop(R)
    def Connected(self) -> "b": return self.on
    @prop(R)
    def Paired(self) -> "b": return True
    @prop(R)
    def ServicesResolved(self) -> "b": return self.on
    @prop(R)
    def Address(self) -> "s": return "AA:BB:CC:DD:EE:01"
    @prop(R)
    def AddressType(self) -> "s": return "public"
    @prop(R)
    def Name(self) -> "s": return "Aerogu34"
    @prop(R)
    def Alias(self) -> "s": return "Aerogu34"
    @prop(R)
    def Adapter(self) -> "o": return A
    @prop(R)
    def UUIDs(self) -> "as": return ["0000180f" + B, "00000000-0196-6107-c967-c5cfb1c2482a"]
    @method()
    def Connect(self): pass
    @method()
    def Disconnect(self): print("DISCONNECT", flush=True)
    def put(s, on): s.on = on; s.emit_properties_changed({"Connected": on, "ServicesResolved": on})

class Service(ServiceInterface):
    def __init__(s, uuid): super().__init__("org.bluez.GattService1"); s.uuid = uuid
    @prop(R)
    def UUID(self) -> "s": return self.uuid
    @prop(R)
    def Primary(self) -> "b": return True
    @prop(R)
    def Device(self) -> "o": return D

class Char(ServiceInterface):
    def __init__(s, uuid, service, flags, value=b""):
        super().__init__("org.bluez.GattCharacteristic1"); s.uuid = uuid; s.service = service; s.flags = flags; s.value = value; s.on = False
    @prop(R)
    def UUID(self) -> "s": return self.uuid
    @prop(R)
    def Service(self) -> "o": return self.service
    @prop(R)
    def Flags(self) -> "as": return self.flags
    @prop(R)
    def Value(self) -> "ay": return self.value
    @prop(R)
    def Notifying(self) -> "b": return self.on
    @prop(R)
    def MTU(self) -> "q": return 65
    @method()
    def ReadValue(self, options: "a{sv}") -> "ay": return self.value
    @method()
    def WriteValue(self, value: "ay", options: "a{sv}"):
        print("WRITE", len(value), flush=True)
        # Answers with the same bytes, the way the keyboard answers: as an indication.
        self.push(bytes(value))
    @method()
    def StartNotify(self): self.on = True; self.emit_properties_changed({"Notifying": True})
    @method()
    def StopNotify(self): self.on = False; self.emit_properties_changed({"Notifying": False})
    def push(s, value): s.value = value; s.emit_properties_changed({"Value": value}) if s.on else None

class Desc(ServiceInterface):
    def __init__(s, char, text): super().__init__("org.bluez.GattDescriptor1"); s.char = char; s.text = text
    @prop(R)
    def UUID(self) -> "s": return "00002901" + B
    @prop(R)
    def Characteristic(self) -> "o": return self.char
    @method()
    def ReadValue(self, options: "a{sv}") -> "ay": return self.text

async def main():
    bus = await MessageBus(bus_type=BusType.SYSTEM).connect()
    device = Device(); right = Char("00002a19" + B, D + "/service0010", ["read", "notify"], bytes([83]))
    left = Char("00002a19" + B, D + "/service0020", ["read", "notify"], bytes([84]))
    rpc = Char("00000001-0196-6107-c967-c5cfb1c2482a", D + "/service0030", ["read", "write", "indicate"])
    for path, thing in [
        (A, Adapter()), (D, device),
        (D + "/service0010", Service("0000180f" + B)), (D + "/service0010/char0011", right),
        (D + "/service0020", Service("0000180f" + B)), (D + "/service0020/char0021", left), (D + "/service0020/char0021/desc0022", Desc(D + "/service0020/char0021", b"Peripheral 0")),
        (D + "/service0030", Service("00000000-0196-6107-c967-c5cfb1c2482a")), (D + "/service0030/char0031", rpc)]:
        bus.export(path, thing)
    await bus.request_name("org.bluez", NameFlag.DO_NOT_QUEUE)
    print("ready", flush=True)
    reader = asyncio.StreamReader(); await asyncio.get_event_loop().connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
    while line := (await reader.readline()).decode().split():
        if line[0] == "battery": [right, left][int(line[1])].push(bytes([int(line[2])]))
        if line[0] == "leave": device.put(False)
        if line[0] == "come": device.put(True)
asyncio.run(main())
