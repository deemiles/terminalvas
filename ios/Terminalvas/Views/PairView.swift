import SwiftUI
import VisionKit

/// Scan the QR code from the Mac (or paste its link) to pair.
struct PairView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var firstRun = false
    @State private var link = ""
    @State private var working = false
    @State private var error: String?
    @State private var scanning = false

    private var canScan: Bool { DataScannerViewController.isSupported && DataScannerViewController.isAvailable }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if firstRun {
                    Image(systemName: "rectangle.3.group.bubble")
                        .font(.system(size: 44))
                        .foregroundStyle(Theme.accent)
                        .padding(.top, 40)
                    Text("Terminalvas on your iPhone")
                        .font(.largeTitle.bold())
                }
                Text("Control every terminal on your Mac from here: type, start new ones, answer Claude.")
                    .foregroundStyle(.secondary)

                VStack(alignment: .leading, spacing: 12) {
                    step(1, "On the Mac, open Terminalvas and click the phone icon in the top bar.")
                    step(2, "Click **Pair an iPhone**.")
                    step(3, "Scan the code with this phone.")
                }
                .padding()
                .background(Theme.panel, in: RoundedRectangle(cornerRadius: 14))

                if canScan {
                    Button {
                        scanning = true
                    } label: {
                        Label("Scan the code", systemImage: "qrcode.viewfinder")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(working)
                }

                VStack(alignment: .leading, spacing: 8) {
                    Text(canScan ? "Or paste the pairing link" : "Paste the pairing link")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    HStack {
                        TextField("terminalvas://pair?d=…", text: $link)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .font(.system(.footnote, design: .monospaced))
                            .padding(10)
                            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 10))
                        Button("Pair") { pair(link) }
                            .buttonStyle(.bordered)
                            .disabled(link.isEmpty || working)
                    }
                }

                if working { ProgressView("Connecting to the Mac…") }
                if let error {
                    Text(error).foregroundStyle(Theme.exited).font(.callout)
                }
            }
            .padding(20)
        }
        .background(Theme.bg.ignoresSafeArea())
        .sheet(isPresented: $scanning) {
            QRScanner { value in
                scanning = false
                pair(value)
            }
            .ignoresSafeArea()
        }
    }

    private func step(_ n: Int, _ text: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(n)").font(.callout.bold()).foregroundStyle(Theme.accent)
            Text(text)
        }
    }

    private func pair(_ value: String) {
        guard let url = URL(string: value.trimmingCharacters(in: .whitespacesAndNewlines)), let code = PairingCode(url: url) else {
            error = "That isn't a Terminalvas pairing code."
            return
        }
        working = true
        error = nil
        Task {
            do {
                try await model.pair(code)
                working = false
                if !firstRun { dismiss() }
            } catch {
                working = false
                self.error = error.localizedDescription
            }
        }
    }
}

/// VisionKit's live scanner, reporting the first QR code it reads.
struct QRScanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        vc.delegate = context.coordinator
        try? vc.startScanning()
        return vc
    }

    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let found: (String) -> Void
        var done = false
        init(found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for item in items {
                if case .barcode(let code) = item, let value = code.payloadStringValue, value.hasPrefix("terminalvas://") {
                    done = true
                    scanner.stopScanning()
                    found(value)
                    return
                }
            }
        }
    }
}
