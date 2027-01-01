import SwiftUI

@main
struct ASADApp: App {
    var body: some Scene {
        WindowGroup { Home() }
    }
}

struct Home: View {
    @State private var safety = Safety()
    var body: some View {
        NavigationStack {
            List(safety.phrases("ko-KR", "en-US"), id: \.self) { pair in
                VStack(alignment: .leading) {
                    Text(pair[0]).font(.headline)
                    Text(pair[1])
                }
            }.navigationTitle("ASAD · 창구")
        }
    }
}
