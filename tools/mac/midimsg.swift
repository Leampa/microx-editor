// midimsg — CoreMIDI channel-message helper for hardware validation.
// Usage:
//   midimsg send <dest-substring> <hexmsg> [hexmsg...]     send channel messages (CC, note, program change)
//   midimsg listen <src-substring> <quiet-sec>             print RX hex lines until silence
// SysEx validation should keep using sxprobe; this tool is deliberately for non-SysEx MIDI.
import CoreMIDI
import Foundation

func dispName(_ o: MIDIObjectRef) -> String {
    var s: Unmanaged<CFString>?
    MIDIObjectGetStringProperty(o, kMIDIPropertyDisplayName, &s)
    return (s?.takeRetainedValue() as String?) ?? ""
}

func hexLine(_ bytes: [UInt8]) -> String { bytes.map { String(format: "%02x", $0) }.joined(separator: " ") }
func parseHex(_ s: String) -> [UInt8] { s.split(separator: " ").compactMap { UInt8($0, radix: 16) } }
func emit(_ s: String) { FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!) }

let a = CommandLine.arguments
guard a.count >= 4 else {
    FileHandle.standardError.write("usage: midimsg send dest hex... | listen src quiet\n".data(using: .utf8)!)
    exit(2)
}
let cmd = a[1]

var client = MIDIClientRef()
MIDIClientCreate("midimsg" as CFString, nil, nil, &client)

if cmd == "send" {
    guard a.count >= 4 else {
        FileHandle.standardError.write("usage: midimsg send dest hex...\n".data(using: .utf8)!)
        exit(2)
    }
    let destSub = a[2].lowercased()
    var dest: MIDIEndpointRef = 0
    for i in 0..<MIDIGetNumberOfDestinations() {
        let d = MIDIGetDestination(i)
        if dispName(d).lowercased().contains(destSub) { dest = d; emit("sending to: \(dispName(d))"); break }
    }
    guard dest != 0 else { emit("ERROR: destination not found"); exit(3) }

    var outPort = MIDIPortRef()
    MIDIOutputPortCreate(client, "out" as CFString, &outPort)
    for arg in a[3...] {
        let bytes = parseHex(arg)
        guard let first = bytes.first, (0x80...0xef).contains(first & 0xf0), bytes.count <= 3 else {
            emit("ERROR: not a channel message: \(hexLine(bytes))")
            exit(4)
        }
        emit("TX " + hexLine(bytes))
        let storage = UnsafeMutableRawPointer.allocate(byteCount: 1024, alignment: MemoryLayout<MIDIPacketList>.alignment)
        let list = storage.assumingMemoryBound(to: MIDIPacketList.self)
        var packet = MIDIPacketListInit(list)
        packet = MIDIPacketListAdd(list, 1024, packet, 0, bytes.count, bytes)
        let status = MIDISend(outPort, dest, list)
        storage.deallocate()
        if status != noErr {
            emit("ERROR: MIDISend status \(status)")
            exit(5)
        }
        usleep(100_000)
    }
    exit(0)
}

if cmd == "listen" {
    let srcSub = a[2].lowercased()
    let quiet = Double(a[3]) ?? 2.0
    var lastRx = Date()
    let lock = NSLock()
    var port = MIDIPortRef()

    var sysex = false
    var msg = [UInt8]()
    var need = 0

    func complete(_ bytes: [UInt8]) {
        lastRx = Date()
        emit("RX " + hexLine(bytes))
    }

    MIDIInputPortCreateWithBlock(client, "in" as CFString, &port) { list, _ in
        lock.lock()
        var p = list.pointee.packet
        for _ in 0..<list.pointee.numPackets {
            let n = Int(p.length)
            withUnsafeBytes(of: p.data) { raw in
                for i in 0..<n {
                    let b = raw[i]
                    if b >= 0xf8 { continue } // realtime bytes may interleave; ignore
                    if b == 0xf0 {
                        sysex = true
                        msg = [b]
                        need = 0
                    } else if sysex {
                        msg.append(b)
                        if b == 0xf7 {
                            complete(msg)
                            sysex = false
                            msg = []
                        }
                    } else if b & 0x80 != 0 {
                        msg = [b]
                        let hi = b & 0xf0
                        need = hi == 0xc0 || hi == 0xd0 ? 2 : 3
                        if need == 1 { complete(msg) }
                    } else if !msg.isEmpty && msg.count < need {
                        msg.append(b)
                        if msg.count == need { complete(msg); msg = []; need = 0 }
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
    guard nsrc > 0 else { emit("ERROR: source not found"); exit(3) }

    lastRx = Date()
    let maxSec = Double(ProcessInfo.processInfo.environment["MIDIMSG_MAXSEC"] ?? "60") ?? 60
    let hardStop = Date().addingTimeInterval(maxSec)
    while Date().timeIntervalSince(lastRx) < quiet && Date() < hardStop { usleep(20_000) }
    exit(0)
}

FileHandle.standardError.write("unknown command \(cmd)\n".data(using: .utf8)!)
exit(2)
