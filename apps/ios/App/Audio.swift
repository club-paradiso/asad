import AVFoundation
import Foundation

// The tap captures the stream continuation, never the SwiftUI state or engine.
private func tap(_ input: AVAudioInputNode, _ format: AVAudioFormat,
                 _ sink: AsyncThrowingStream<[Float], Error>.Continuation) throws {
    guard format.channelCount > 0, format.sampleRate > 0,
          let mono = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
          let converter = AVAudioConverter(from: format, to: mono) else { throw Fault.audio }
    converter.primeMethod = .none
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
        let capacity = ceil(Double(buffer.frameLength) * 16000 / format.sampleRate) + 16
        guard capacity <= 4096, let out = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: UInt32(capacity)) else {
            sink.finish(throwing: Fault.audio); return
        }
        var sent = false
        var error: NSError?
        let result = converter.convert(to: out, error: &error) { _, status in
            if sent { status.pointee = .noDataNow; return nil }
            sent = true
            status.pointee = .haveData
            return buffer
        }
        guard result != .error, let p = out.floatChannelData?[0] else {
            sink.finish(throwing: Fault.audio); return
        }
        if out.frameLength == 0 { return }
        let samples = UnsafeBufferPointer(start: p, count: Int(out.frameLength)).map { min(1, max(-1, $0)) }
        if case .dropped = sink.yield(samples) { sink.finish(throwing: Fault.interrupted) }
    }
}

@MainActor
final class Audio {
    private let engine = AVAudioEngine()
    private let system = AVAudioSession.sharedInstance()
    private var sink: AsyncThrowingStream<[Float], Error>.Continuation?
    private let voice = AVSpeechSynthesizer()
    var privateRoute: Bool {
        let ports = system.currentRoute.outputs
        return !ports.isEmpty && ports.allSatisfy {
            [.headphones,.bluetoothA2DP,.bluetoothHFP,.bluetoothLE].contains($0.portType)
        }
    }
    func start() throws -> AsyncThrowingStream<[Float], Error> {
        stop()
        try system.setCategory(.playAndRecord, mode: .measurement, options: [.allowBluetooth, .allowBluetoothA2DP])
        try system.setActive(true)
        let input = engine.inputNode
        let (stream, continuation) = AsyncThrowingStream<[Float], Error>.makeStream(bufferingPolicy: .bufferingOldest(100))
        do {
            try tap(input, input.outputFormat(forBus: 0), continuation)
            sink = continuation
            try engine.start()
            return stream
        } catch { stop(); throw error }
    }
    func finish() {
        if let sink {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            sink.finish()
            self.sink = nil
        }
    }
    func stop() {
        finish()
        voice.stopSpeaking(at: .immediate)
        try? system.setActive(false, options: .notifyOthersOnDeactivation)
    }
    func speak(_ text: String, language: String, earbud: Bool) throws {
        stop()
        try system.setCategory(.playback, mode: .spokenAudio)
        try system.setActive(true)
        guard !earbud || privateRoute, let v = AVSpeechSynthesisVoice(language: language) else {
            stop(); throw Fault.audio
        }
        let request = AVSpeechUtterance(string: text)
        request.voice = v
        voice.speak(request)
    }
}
