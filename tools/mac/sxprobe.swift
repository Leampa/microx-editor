// sxprobe — CoreMIDI SysEx probe with correct request memory lifetime.
// Usage: sxprobe <dest-substring> <src-substring> <quiet-sec> <hexmsg> [hexmsg...]
// Prints "RX <hex>" lines for every SysEx reply, "TX <hex>" for what it sends, exits after
// quiet-sec of silence (hard cap: SXPROBE_MAXSEC env, default 60).
import CoreMIDI
import Foundation

func dispName(_ o: MIDIObjectRef) -> String {
    var s: Unmanaged<CFString>?
    MIDIObjectGetStringProperty(o, kMIDIPropertyDisplayName, &s)
    return (s?.takeRetainedValue() as String?) ?? ""
}

let a = CommandLine.arguments
guard a.count >= 5 else {
    FileHandle.standardError.write("usage: sxprobe dest src quiet hex...\n".data(using: .utf8)!)
    exit(2)
}
let destSub = a[1].lowercased()
let srcSub = a[2].lowercased()
let quiet = Double(a[3]) ?? 2.0
let msgs: [[UInt8]] = a[4...].map { s in s.split(separator: " ").compactMap { UInt8($0, radix: 16) } }

let out = FileHandle.standardOutput
func emit(_ s: String) { out.write((s + "\n").data(using: .utf8)!) }

var client = MIDIClientRef()
MIDIClientCreate("sxprobe" as CFString, nil, nil, &client)

var buf = [UInt8](), inSysex = false
var lastRx = Date()
let lock = NSLock()
var lastMessage = [UInt8]()

var port = MIDIPortRef()
MIDIInputPortCreateWithBlock(client, "in" as CFString, &port) { list, _ in
    lock.lock()
    var p = list.pointee.packet
    for _ in 0..<list.pointee.numPackets {
        let n = Int(p.length)
        withUnsafeBytes(of: p.data) { raw in
            for i in 0..<n {
                let b = raw[i]
                if b >= 0xF8 { continue }
                if b == 0xF0 { buf = [b]; inSysex = true }
                else if inSysex {
                    buf.append(b)
                    if b == 0xF7 {
                        inSysex = false
                        lastRx = Date()
                        lastMessage = buf
                        emit("RX " + buf.map { String(format: "%02x", $0) }.joined(separator: " "))
                        buf = []
                    }
                }
            }
        }
        p = MIDIPacketNext(&p).pointee
    }
    lock.unlock()
}

var nsrc = 0
for i in 0..<MIDIGetNumberOfSources() {
    let s = MIDIGetSource(i)
    if dispName(s).lowercased().contains(srcSub) {
        MIDIPortConnectSource(port, s, nil)
        nsrc += 1
        emit("listening: \(dispName(s))")
    }
}
var dest: MIDIEndpointRef = 0
for i in 0..<MIDIGetNumberOfDestinations() {
    let d = MIDIGetDestination(i)
    if dispName(d).lowercased().contains(destSub) {
        dest = d
        emit("sending to: \(dispName(d))")
        break
    }
}
guard nsrc > 0, dest != 0 else {
    emit("ERROR: endpoints not found (src matches=\(nsrc) dest=\(dest != 0))")
    exit(3)
}

var outPort = MIDIPortRef()
MIDIOutputPortCreate(client, "out" as CFString, &outPort)

// Correct lifetime: heap-allocate the request, free it in the completion callback.
func send(_ bytes: [UInt8]) {
    let req = UnsafeMutablePointer<MIDISysexSendRequest>.allocate(capacity: 1)
    let data = UnsafeMutablePointer<UInt8>.allocate(capacity: bytes.count)
    data.initialize(from: bytes, count: bytes.count)
    let done = UnsafeMutablePointer<Bool>.allocate(capacity: 1)
    done.initialize(to: false)
    req.initialize(to: MIDISysexSendRequest(
        destination: dest,
        data: UnsafePointer(data),
        bytesToSend: UInt32(bytes.count),
        complete: false,
        reserved: (0, 0, 0),
        completionProc: { r in
            if let ctx = r.pointee.completionRefCon {
                ctx.assumingMemoryBound(to: Bool.self).pointee = true
            }
        },
        completionRefCon: UnsafeMutableRawPointer(done)
    ))
    let status = MIDISendSysex(req)
    if status != noErr {
        emit("ERROR: MIDISendSysex status \(status)")
        data.deallocate(); req.deallocate(); done.deallocate()
        return
    }
    var waited = 0
    while !done.pointee && waited < 10_000 {
        usleep(1000)
        waited += 1
    }
    data.deallocate()
    req.deallocate()
    done.deallocate()
    if waited >= 10_000 { emit("ERROR: send completion timeout") }
}

for m in msgs {
    emit("TX " + m.map { String(format: "%02x", $0) }.joined(separator: " "))
    send(m)
    usleep(150_000)
}

lastRx = Date()
let maxSec = Double(ProcessInfo.processInfo.environment["SXPROBE_MAXSEC"] ?? "60") ?? 60
let hardStop = Date().addingTimeInterval(maxSec)
while Date().timeIntervalSince(lastRx) < quiet && Date() < hardStop { usleep(20_000) }
exit(0)
