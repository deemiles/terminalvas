import SwiftUI

struct RootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        Group {
            if model.macs.isEmpty {
                PairView(firstRun: true)
            } else {
                BoardView()
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .overlay(alignment: .top) {
            if let banner = model.banner {
                Text(banner)
                    .font(.callout)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                    .padding()
                    .onTapGesture { model.banner = nil }
                    .task {
                        try? await Task.sleep(nanoseconds: 4_000_000_000)
                        model.banner = nil
                    }
            }
        }
    }
}
