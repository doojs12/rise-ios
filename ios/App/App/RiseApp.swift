import SwiftUI
import WebKit
import UniformTypeIdentifiers

// MARK: - Liquid Glass helpers (real iOS 26 glass, material fallback before)

// Approved design: black hero, royal blue, white sheet, lime accent.
let riseBlue = Color(red: 0.0, green: 0.23, blue: 1.0)
let riseDeepBlue = Color(red: 0.0, green: 0.08, blue: 0.72)
let riseLime = Color(red: 0.82, green: 1.0, blue: 0.45)

struct GlassCard: ViewModifier {
    var radius: CGFloat = 20
    func body(content: Content) -> some View {
        content
            .background(Color(UIColor.secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}
extension View {
    func glassCard(radius: CGFloat = 20) -> some View { modifier(GlassCard(radius: radius)) }
}

struct PrimaryButtonStyle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glassProminent).tint(riseBlue).foregroundStyle(.white)
        } else {
            content.buttonStyle(.borderedProminent).tint(riseBlue).foregroundStyle(.white)
        }
    }
}
struct SecondaryButtonStyle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glass)
        } else {
            content.buttonStyle(.bordered).tint(.primary)
        }
    }
}
struct TabGlass: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: Capsule())
        } else {
            content.background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(Color.primary.opacity(0.08), lineWidth: 1))
        }
    }
}
extension View {
    func primaryGlass() -> some View { modifier(PrimaryButtonStyle()) }
    func secondaryGlass() -> some View { modifier(SecondaryButtonStyle()) }
}

// MARK: - Models

struct AccountState: Equatable {
    var signedIn = false
    var name = ""
    var email = ""
    var plan = "free"
    var credits = 0          // -1 = unlimited
    var videos = 0
    var bytes: Double = 0
}
struct VideoInfo: Equatable {
    var width = 0, height = 0, frames = 0, cost = 0
    var fps = 0.0, duration = 0.0, bitrate = 0.0, size = 0.0
    var codec = "", audio = ""
    var fragmented = false, already = false
}
struct RecentItem: Codable, Identifiable {
    var id: String
    var name: String
    var size: Double
    var res: String
    var ts: Double
}

// MARK: - Bridge to engine.js / backend.js in a hidden WKWebView

final class Bridge: NSObject, ObservableObject, WKScriptMessageHandler, WKURLSchemeHandler {
    @Published var ready = false
    @Published var account = AccountState()
    @Published var info: VideoInfo?
    @Published var busy = false
    @Published var progressStep = ""
    @Published var progressPct = 0
    @Published var resultURL: URL?
    @Published var resultNote = ""
    @Published var alertText: String?
    @Published var showAuth = false
    @Published var recent: [RecentItem] = []

    var inputURL: URL?
    var inputName = "video.mp4"
    private var chunks: [Int: Data] = [:]
    private var chunkTotal = 0
    let webView: WKWebView

    override init() {
        let cfg = WKWebViewConfiguration()
        let ucc = WKUserContentController()
        cfg.userContentController = ucc
        webView = WKWebView(frame: .zero, configuration: cfg)
        super.init()
        ucc.add(self, name: "rise")
        cfg.setURLSchemeHandler(self, forURLScheme: "capacitor")
        cfg.setURLSchemeHandler(self, forURLScheme: "risefile")
        webView.isOpaque = false
        webView.backgroundColor = .black
        loadBridge()
        loadRecent()
    }

    func loadBridge() {
        webView.load(URLRequest(url: URL(string: "capacitor://localhost/native.html")!))
    }
    func js(_ code: String) { webView.evaluateJavaScript(code, completionHandler: nil) }
    func refreshAccount() { js("RiseNative.account()") }
    func signOut() { js("RiseNative.signOut()") }

    func analyse(url: URL, name: String) {
        inputURL = url; inputName = name
        info = nil; resultURL = nil; resultNote = ""
        let safe = name.replacingOccurrences(of: "'", with: "")
        js("RiseNative.analyse('\(safe)')")
    }
    func process(method: String, use1080: Bool) {
        busy = true; progressPct = 0; progressStep = "جاري التجهيز…"
        chunks = [:]; chunkTotal = 0
        js("RiseNative.process('\(method)', \(use1080))")
    }

    // Serve bundled www/ over capacitor:// and the picked video over risefile://
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { task.didFailWithError(URLError(.badURL)); return }
        if url.scheme == "risefile" {
            guard let f = inputURL, let data = try? Data(contentsOf: f) else {
                task.didFailWithError(URLError(.fileDoesNotExist)); return
            }
            task.didReceive(URLResponse(url: url, mimeType: "video/mp4", expectedContentLength: data.count, textEncodingName: nil))
            task.didReceive(data); task.didFinish(); return
        }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/native.html" }
        let rel = String(path.dropFirst())
        guard let base = Bundle.main.resourceURL?.appendingPathComponent("public"),
              let data = try? Data(contentsOf: base.appendingPathComponent(rel)) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let mime: String
        switch (rel as NSString).pathExtension.lowercased() {
        case "html": mime = "text/html"
        case "js": mime = "text/javascript"
        case "css": mime = "text/css"
        case "json", "webmanifest": mime = "application/json"
        case "png": mime = "image/png"
        case "jpg", "jpeg": mime = "image/jpeg"
        case "svg": mime = "image/svg+xml"
        case "woff2": mime = "font/woff2"
        case "mp4": mime = "video/mp4"
        default: mime = "application/octet-stream"
        }
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: "utf-8"))
        task.didReceive(data); task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        DispatchQueue.main.async {
            switch type {
            case "ready":
                self.ready = true; self.refreshAccount()
            case "account":
                var a = AccountState()
                a.signedIn = body["signedIn"] as? Bool ?? false
                a.name = body["name"] as? String ?? ""
                a.email = body["email"] as? String ?? ""
                a.plan = body["plan"] as? String ?? "free"
                a.credits = body["credits"] as? Int ?? 0
                a.videos = body["videos"] as? Int ?? 0
                a.bytes = body["bytes"] as? Double ?? 0
                self.account = a
                if a.signedIn { self.showAuth = false }
            case "analysed":
                var i = VideoInfo()
                i.width = body["width"] as? Int ?? 0
                i.height = body["height"] as? Int ?? 0
                i.frames = body["frames"] as? Int ?? 0
                i.cost = body["cost"] as? Int ?? 0
                i.fps = body["fps"] as? Double ?? 0
                i.duration = body["duration"] as? Double ?? 0
                i.bitrate = body["bitrate"] as? Double ?? 0
                i.size = body["size"] as? Double ?? 0
                i.codec = body["codec"] as? String ?? ""
                i.audio = body["audio"] as? String ?? ""
                i.fragmented = body["fragmented"] as? Bool ?? false
                i.already = body["already"] as? Bool ?? false
                self.info = i
            case "progress":
                self.progressStep = body["step"] as? String ?? ""
                self.progressPct = body["pct"] as? Int ?? 0
            case "chunk":
                if let idx = body["i"] as? Int, let total = body["total"] as? Int,
                   let b64 = body["data"] as? String, let d = Data(base64Encoded: b64) {
                    self.chunks[idx] = d; self.chunkTotal = total
                }
            case "done":
                self.busy = false; self.progressPct = 100
                var data = Data()
                for i in 0..<self.chunkTotal { if let d = self.chunks[i] { data.append(d) } }
                self.chunks = [:]
                let base = (self.inputName as NSString).deletingPathExtension
                let name = base + "_rise.mp4"
                let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                    .appendingPathComponent("Recent", isDirectory: true)
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let out = dir.appendingPathComponent(name)
                try? data.write(to: out)
                self.resultURL = out
                var note = "جاهز ✓ احفظه في الملفات ثم ارفعه من TikTok Studio، وانشره زي ما هو."
                if let fb = body["fallback"] as? String, !fb.isEmpty {
                    note = "الطريقة المختارة ما انطبقت (\(fb)) — استخدمنا البديل. " + note
                }
                if body["defragmented"] as? Bool == true {
                    note = "هالملف كان مجزّأ — أعدنا بناءه وطبقنا Prism عليه. " + note
                }
                self.resultNote = note
                let res = self.info.map { "\($0.width)×\($0.height)" } ?? ""
                self.recent.insert(RecentItem(id: UUID().uuidString, name: name,
                    size: Double(data.count), res: res, ts: Date().timeIntervalSince1970), at: 0)
                self.recent = Array(self.recent.prefix(8))
                self.saveRecent()
            case "needSignIn":
                self.busy = false; self.showAuth = true
            case "error":
                self.busy = false
                self.alertText = body["message"] as? String ?? "صار خطأ"
            default: break
            }
        }
    }

    private var recentKey: String { "rise.recent.v1" }
    func loadRecent() {
        if let d = UserDefaults.standard.data(forKey: recentKey),
           let list = try? JSONDecoder().decode([RecentItem].self, from: d) { recent = list }
    }
    func saveRecent() {
        if let d = try? JSONEncoder().encode(recent) { UserDefaults.standard.set(d, forKey: recentKey) }
    }
    func recentURL(_ item: RecentItem) -> URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Recent").appendingPathComponent(item.name)
    }
}

struct BridgeWebView: UIViewRepresentable {
    let bridge: Bridge
    func makeUIView(context: Context) -> WKWebView { bridge.webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
struct AuthWebView: UIViewRepresentable {
    let bridge: Bridge
    func makeUIView(context: Context) -> WKWebView {
        bridge.webView.load(URLRequest(url: URL(string: "capacitor://localhost/native.html?auth=1")!))
        return bridge.webView
    }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

// MARK: - Shared bits

func fmtBytes(_ n: Double) -> String {
    if n >= 1_073_741_824 { return String(format: "%.2f GB", n / 1_073_741_824) }
    if n >= 1_048_576 { return String(format: "%.1f MB", n / 1_048_576) }
    return String(format: "%.0f KB", n / 1024)
}
func fmtDur(_ s: Double) -> String {
    let t = Int(s.rounded()); return "\(t / 60):\(String(format: "%02d", t % 60))"
}

struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

// MARK: - Root

struct RootView: View {
    @StateObject var bridge = Bridge()
    @State private var tab = 0
    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            BridgeWebView(bridge: bridge).frame(width: 1, height: 1).opacity(0.01)
            Group {
                switch tab {
                case 1: GuideView()
                case 2: AccountView(bridge: bridge)
                case 3: HomeView(bridge: bridge, tab: $tab)
                default: MainView(bridge: bridge)
                }
            }
            VStack {
                Spacer()
                tabBar.padding(.horizontal, 16).padding(.bottom, 8)
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .sheet(isPresented: $bridge.showAuth) {
            ZStack { Color(UIColor.systemBackground).ignoresSafeArea(); AuthWebView(bridge: bridge) }
                .environment(\.layoutDirection, .rightToLeft)
                .onDisappear { bridge.loadBridge() }
        }
        .alert("تنبيه", isPresented: Binding(
            get: { bridge.alertText != nil },
            set: { if !$0 { bridge.alertText = nil } })) {
            Button("تمام", role: .cancel) {}
        } message: { Text(bridge.alertText ?? "") }
    }

    var tabBar: some View {
        let items: [(Int, String)] = [
            (0, "house.fill"), (1, "scissors"), (2, "person.crop.circle"), (3, "chart.bar")
        ]
        return HStack(spacing: 6) {
            ForEach(items, id: \.0) { item in
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = item.0 }
                } label: {
                    Image(systemName: item.1)
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(tab == item.0 ? .white : Color.gray)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(tab == item.0 ? riseBlue : Color.clear,
                                    in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .shadow(color: tab == item.0 ? riseBlue.opacity(0.45) : .clear, radius: 12, y: 4)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(8)
        .background(Color(red: 0.96, green: 0.96, blue: 0.97),
                    in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 24, y: 8)
    }
}

// MARK: - Main (approved blue design: hero + quality card + white sheet)

struct BlueTorus: View {
    var body: some View {
        ZStack {
            // tick arc
            ForEach(0..<41, id: \.self) { i in
                Capsule()
                    .fill(Color.white.opacity(0.55))
                    .frame(width: 1.5, height: i % 5 == 0 ? 12 : 7)
                    .offset(y: -118)
                    .rotationEffect(.degrees(Double(i) * 4.5 - 90))
            }
            .offset(y: 118)
            // glossy blue rings
            ForEach(0..<4, id: \.self) { i in
                Ellipse()
                    .stroke(
                        LinearGradient(colors: [
                            Color(red: 0.35, green: 0.6, blue: 1.0),
                            riseBlue, riseDeepBlue,
                            Color(red: 0.2, green: 0.45, blue: 1.0)
                        ], startPoint: .topLeading, endPoint: .bottomTrailing),
                        lineWidth: 34 - CGFloat(i) * 5)
                    .frame(width: 300 - CGFloat(i) * 34, height: 190 - CGFloat(i) * 22)
                    .rotationEffect(.degrees(-8 + Double(i) * 5))
                    .shadow(color: riseBlue.opacity(0.55), radius: 18, y: 10)
            }
            Ellipse()
                .fill(LinearGradient(colors: [Color.white.opacity(0.5), .clear],
                                     startPoint: .top, endPoint: .center))
                .frame(width: 220, height: 90)
                .offset(y: -42)
                .blur(radius: 18)
        }
        .frame(height: 190)
    }
}

struct MainView: View {
    @ObservedObject var bridge: Bridge
    @State private var picking = false
    @State private var method = "hdq"
    @State private var use1080 = false
    @State private var sharing = false
    @State private var shareItem: RecentItem?
    @State private var filter = 0
    @State private var hideBalance = false

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(spacing: 0) {
                hero
                qualityCard
                whiteSheet
            }
            .padding(.bottom, 96)
        }
        .background(Color.black)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.movie, .video]) { res in
            if case .success(let url) = res { importFile(url) }
        }
        .sheet(isPresented: $sharing) {
            if let u = bridge.resultURL { ShareSheet(items: [u]) }
        }
        .sheet(item: $shareItem) { item in ShareSheet(items: [bridge.recentURL(item)]) }
    }

    // Black hero
    var hero: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Circle()
                    .fill(LinearGradient(colors: [riseBlue, riseDeepBlue],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 48, height: 48)
                    .overlay(Image(systemName: "person.fill").foregroundStyle(.white))
                Spacer()
                HStack(spacing: 6) {
                    Text("كل المشاريع").fontWeight(.medium)
                    Image(systemName: "chevron.down").font(.caption.weight(.bold))
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 20).padding(.vertical, 13)
                .background(Color.white.opacity(0.1), in: Capsule())
                .overlay(Capsule().strokeBorder(Color.white.opacity(0.18), lineWidth: 1))
                Spacer()
                ZStack(alignment: .topTrailing) {
                    Image(systemName: "bell")
                        .font(.system(size: 19))
                        .foregroundStyle(.white)
                        .frame(width: 48, height: 48)
                        .background(Color.white.opacity(0.1),
                                    in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
                    Circle().fill(riseLime).frame(width: 10, height: 10).offset(x: -10, y: 10)
                }
            }
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("رصيدك").foregroundStyle(Color.white.opacity(0.65))
                    if bridge.account.signedIn {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(hideBalance ? "••" :
                                 (bridge.account.credits < 0 ? "∞" : "\(bridge.account.credits)"))
                                .font(.system(size: 54, weight: .bold))
                            Text("مقطعًا").font(.title2.weight(.semibold))
                        }
                        .foregroundStyle(.white)
                    } else {
                        Button { bridge.showAuth = true } label: {
                            Text("سجّل دخولك").font(.title2.weight(.bold)).foregroundStyle(.white)
                        }
                    }
                }
                Spacer()
                Button { hideBalance.toggle() } label: {
                    Image(systemName: hideBalance ? "eye.slash" : "eye")
                        .foregroundStyle(.white)
                        .frame(width: 52, height: 52)
                        .background(Color.white.opacity(0.1),
                                    in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 17, style: .continuous)
                            .strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
                }
            }
            ZStack {
                BlueTorus()
                Button { picking = true } label: {
                    HStack(spacing: 10) {
                        Text(bridge.inputURL == nil ? "اختر مقطعًا" : bridge.inputName)
                            .font(.title3.weight(.semibold)).lineLimit(1)
                        Image(systemName: "arrow.up.right").fontWeight(.bold)
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 30).padding(.vertical, 16)
                }
                .modifier(GlassPill())
                .offset(y: 18)
            }
            .padding(.top, 6)
        }
        .padding(.horizontal, 22)
        .padding(.top, 14)
        .background(Color.black)
    }

    // Blue quality card with bars
    var qualityCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("جودة مقاطعك").font(.title3.weight(.bold)).foregroundStyle(.white)
                Spacer()
                Text("عرض الكل").font(.subheadline).foregroundStyle(Color.white.opacity(0.85))
            }
            HStack(alignment: .bottom, spacing: 14) {
                ForEach(0..<5, id: \.self) { i in
                    VStack(spacing: 8) {
                        if i == 3 {
                            Text("4K").font(.caption.weight(.bold))
                                .padding(.horizontal, 14).padding(.vertical, 5)
                                .background(.white, in: Capsule())
                                .foregroundStyle(.black)
                        }
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(i == 3 ? AnyShapeStyle(LinearGradient(
                                    colors: [riseLime, Color(red: 0.65, green: 0.95, blue: 0.35)],
                                    startPoint: .top, endPoint: .bottom))
                                  : AnyShapeStyle(Color.white.opacity(0.22)))
                            .frame(height: [52, 74, 92, 118, 84][i])
                            .overlay(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .strokeBorder(Color.white.opacity(i == 3 ? 0 : 0.35), lineWidth: 1))
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(.top, 10)
        }
        .padding(22)
        .padding(.bottom, 34)
        .background(
            LinearGradient(colors: [riseBlue, riseDeepBlue],
                           startPoint: .topTrailing, endPoint: .bottomLeading),
            in: RoundedRectangle(cornerRadius: 30, style: .continuous))
        .padding(.horizontal, 4)
        .offset(y: -6)
    }

    // White sheet: optimizer controls + recent
    var whiteSheet: some View {
        VStack(alignment: .leading, spacing: 18) {
            Capsule().fill(Color.gray.opacity(0.35)).frame(width: 44, height: 5)
                .frame(maxWidth: .infinity)
            HStack {
                Text("آخر المقاطع").font(.title2.weight(.bold))
                Spacer()
                Text("عرض الكل").font(.subheadline).foregroundStyle(.secondary)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(Array(["الكل", "جاهزة", "قيد التجهيز", "مسودات"].enumerated()), id: \.offset) { i, t in
                        Button {
                            withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { filter = i }
                        } label: {
                            Text(t).fontWeight(.semibold)
                                .foregroundStyle(filter == i ? .white : Color.gray)
                                .padding(.horizontal, 22).padding(.vertical, 12)
                                .background(filter == i ? riseBlue : Color.gray.opacity(0.12), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            if let info = bridge.info { statsCard(info); modeCard(info); optionsCard(info) }
            if bridge.busy { progressCard }
            if bridge.resultURL != nil { resultCard }
            if bridge.info != nil { processButton }
            recentList
        }
        .padding(22)
        .padding(.bottom, 30)
        .background(Color.white,
                    in: RoundedRectangle(cornerRadius: 34, style: .continuous))
        .foregroundStyle(.black)
        .offset(y: -30)
    }

    var recentList: some View {
        Group {
            if bridge.recent.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "film.stack").font(.system(size: 34, weight: .light))
                        .foregroundStyle(riseBlue)
                    Text("ما جهّزت شيء بعد").fontWeight(.semibold)
                    Text("اختر مقطعًا من فوق وابدأ.").font(.subheadline).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 26)
            } else {
                ForEach(bridge.recent) { item in
                    Button { shareItem = item } label: {
                        HStack(spacing: 14) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(LinearGradient(colors: [riseBlue, riseDeepBlue],
                                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                                    .frame(width: 92, height: 62)
                                Image(systemName: "play.fill").foregroundStyle(.white)
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                Text(item.name).fontWeight(.semibold).lineLimit(1)
                                Text("\(fmtBytes(item.size))\(item.res.isEmpty ? "" : " · \(item.res)")")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            HStack(spacing: 4) {
                                Image(systemName: "checkmark").font(.caption2.weight(.bold))
                                Text("جاهز").font(.caption.weight(.semibold))
                            }
                            .foregroundStyle(Color(red: 0.1, green: 0.65, blue: 0.25))
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .background(Color.green.opacity(0.14), in: Capsule())
                        }
                        .foregroundStyle(.black)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    func stat(_ label: String, _ value: String) -> some View {
        VStack(spacing: 4) {
            Text(value).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity).padding(.vertical, 12)
    }
    func statsCard(_ i: VideoInfo) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                stat("الدقة", i.width > 0 ? "\(i.width)×\(i.height)" : "—")
                stat("الفريمات", i.fps > 0 ? "\(Int(i.fps.rounded()))" : "—")
                stat("الكوديك", i.codec.isEmpty ? "—" : i.codec)
                stat("المدة", fmtDur(i.duration))
            }
            Divider()
            HStack(spacing: 0) {
                stat("البتريت", i.bitrate > 0 ? String(format: "%.1f Mbps", i.bitrate / 1e6) : "—")
                stat("عدد الفريمات", i.frames > 0 ? "\(i.frames)" : "—")
                stat("الصوت", i.audio.isEmpty ? "بدون صوت" : i.audio)
                stat("الحجم", fmtBytes(i.size))
            }
            if i.already {
                Text("هالملف مجهّز مسبقًا بـ Prism — اختر النسخة الأصلية.")
                    .font(.footnote).foregroundStyle(.secondary).padding(.bottom, 12)
            }
        }
        .padding(.horizontal, 8)
        .background(Color.gray.opacity(0.08),
                    in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    func modeCard(_ i: VideoInfo) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("طريقة التجهيز").font(.headline)
            HStack(spacing: 10) {
                modeButton("جودة عالية", "hdq", enabled: true)
                modeButton("نعومة 120", "smooth", enabled: i.fps >= 45)
            }
            Text(method == "smooth"
                 ? "نعومة 120 تحفظ كل فريمات مقطعك، بس المدة الظاهرة تكبر ×2–×4 ويطلع بطيء على الكمبيوتر."
                 : "جودة عالية: مدة طبيعية، وأفضل إذا مقطعك فيه صوت ولو خفيف. بدون صوت نستخدم Prism 3.5 ونعلمك.")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }
    func modeButton(_ title: String, _ m: String, enabled: Bool) -> some View {
        Button {
            if enabled { withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { method = m } }
        } label: {
            Text(title).fontWeight(.semibold)
                .frame(maxWidth: .infinity).padding(.vertical, 14)
                .foregroundStyle(method == m ? .white : Color.gray)
                .background(method == m ? riseBlue : Color.gray.opacity(0.12), in: Capsule())
                .opacity(enabled ? 1 : 0.35)
        }
        .buttonStyle(.plain)
    }

    func optionsCard(_ i: VideoInfo) -> some View {
        Group {
            if min(i.width, i.height) > 1080 {
                Toggle(isOn: $use1080) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("تحويل إلى 1080p").fontWeight(.semibold)
                        Text("اختياري ومطفأ افتراضيًا — 4K تبقى كما هي بدون تحويل.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .tint(riseBlue)
                .padding(16)
                .background(Color.gray.opacity(0.08),
                            in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            }
        }
    }

    var progressCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(bridge.progressStep).font(.subheadline).lineLimit(1)
                Spacer()
                Text("\(bridge.progressPct)%").fontWeight(.semibold)
            }
            ProgressView(value: Double(bridge.progressPct), total: 100).tint(riseBlue)
        }
        .padding(16)
        .background(Color.gray.opacity(0.08),
                    in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    var resultCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label("جاهز", systemImage: "checkmark.circle.fill")
                .font(.headline).foregroundStyle(riseBlue)
            Text(bridge.resultNote).font(.subheadline).foregroundStyle(.secondary)
            VStack(spacing: 10) {
                Button { sharing = true } label: {
                    Label("1 · احفظ في الملفات", systemImage: "square.and.arrow.up")
                        .fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 8)
                }.primaryGlass()
                Button {
                    if let u = URL(string: "https://www.tiktok.com/tiktokstudio/upload?from=upload") {
                        UIApplication.shared.open(u)
                    }
                } label: {
                    Label("2 · ارفع من TikTok Studio", systemImage: "arrow.up.circle")
                        .fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 8)
                }.secondaryGlass()
            }
        }
        .padding(16)
        .background(Color.gray.opacity(0.08),
                    in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    var processButton: some View {
        Button {
            if !bridge.account.signedIn { bridge.showAuth = true; return }
            bridge.process(method: method, use1080: use1080)
        } label: {
            Text(bridge.busy ? "جاري التجهيز…" : "جهّز الفيديو")
                .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 10)
        }
        .primaryGlass()
        .disabled(bridge.busy)
    }

    func importFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(url.lastPathComponent)
        try? FileManager.default.removeItem(at: tmp)
        do {
            try FileManager.default.copyItem(at: url, to: tmp)
            bridge.analyse(url: tmp, name: url.lastPathComponent)
        } catch {
            bridge.alertText = "تعذّر فتح الملف"
        }
    }
}

struct GlassPill: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular.tint(riseBlue.opacity(0.55)), in: Capsule())
        } else {
            content.background(riseBlue.opacity(0.75), in: Capsule())
                .overlay(Capsule().strokeBorder(Color.white.opacity(0.35), lineWidth: 1))
        }
    }
}

// MARK: - Home (stats)

struct HomeView: View {
    @ObservedObject var bridge: Bridge
    @Binding var tab: Int
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Rise").font(.system(size: 38, weight: .bold))
                    Text("ارفع بجودتك الأصلية، حتى 4K و120 فريم.").foregroundStyle(.secondary)
                }
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Image(systemName: "bolt.fill").foregroundStyle(riseBlue)
                        Text(bridge.account.signedIn
                             ? (bridge.account.credits < 0 ? "نقاط غير محدودة" : "\(bridge.account.credits) نقطة متبقية")
                             : "غير مسجّل")
                            .font(.headline)
                        Spacer()
                        Text(bridge.account.plan.capitalized).foregroundStyle(.secondary)
                    }
                    Text("كل التجهيز يصير على جهازك، والمقطع ما ينرفع لأي سيرفر.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .padding(18).glassCard()
                Button { tab = 0 } label: {
                    Label("جهّز مقطع", systemImage: "wand.and.stars")
                        .fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 10)
                }.primaryGlass()
            }
            .padding(20).padding(.bottom, 110)
        }
        .background(Color.white)
        .foregroundStyle(.black)
    }
}

// MARK: - Guide

struct GuideView: View {
    let steps: [(String, String)] = [
        ("صدّر 60 فريم وفيه صوت", "من الكاميرا أو محررك، بصيغة H.264 أو HEVC. أي صوت ولو خفيف — طريقة الجودة العالية تحتاجه."),
        ("اختر المقطع من الملفات", "احفظه أول: الصور ← مشاركة ← حفظ في الملفات. الاختيار من مكتبة الصور ممكن ينزّله لـ30 فريم."),
        ("جهّزه", "ضغطة وحدة وخلال ثواني، كل شيء على جهازك."),
        ("احفظه في الملفات", "مو في الصور — الصور تصغّر المقطع."),
        ("ارفعه من TikTok Studio", "اختر ملف _rise من الملفات، خلّ الخصوصية «الجميع»، وانشره زي ما هو — بدون إضافة صوت أو قص داخل تيك توك، أي تعديل يرجّع الضغط.")
    ]
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("الدليل").font(.system(size: 38, weight: .bold))
                    Text("خمس خطوات وخلصت.").foregroundStyle(.secondary)
                }
                ForEach(Array(steps.enumerated()), id: \.offset) { idx, s in
                    HStack(alignment: .top, spacing: 14) {
                        Text("\(idx + 1)")
                            .font(.headline).foregroundStyle(.white)
                            .frame(width: 34, height: 34)
                            .background(riseBlue, in: Circle())
                        VStack(alignment: .leading, spacing: 4) {
                            Text(s.0).fontWeight(.semibold)
                            Text(s.1).font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(18)
                    .background(Color.gray.opacity(0.08),
                                in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("ليش لازم يكون فيه صوت؟").fontWeight(.semibold)
                    Text("التعديل يكون على نهاية الصوت، وهو اللي يخلي تيك توك يعرض ملفك الأصلي. بدون صوت نستخدم Prism 3.5 بداله.")
                        .font(.subheadline).foregroundStyle(.secondary)
                    Text("وش الفرق بين الوضعين؟").fontWeight(.semibold).padding(.top, 6)
                    Text("جودة عالية: مدة طبيعية وهي الموصى بها. نعومة 120: تحفظ كل الفريمات بس المدة الظاهرة تكبر ×4.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(18)
                .background(Color.gray.opacity(0.08),
                            in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            }
            .padding(20).padding(.bottom, 110)
        }
        .background(Color.white)
        .foregroundStyle(.black)
    }
}

// MARK: - Account

struct AccountView: View {
    @ObservedObject var bridge: Bridge
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("حسابي").font(.system(size: 38, weight: .bold))
                if bridge.account.signedIn {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 14) {
                            Circle()
                                .fill(LinearGradient(colors: [riseBlue, riseDeepBlue],
                                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                                .frame(width: 56, height: 56)
                                .overlay(Image(systemName: "person.fill")
                                    .font(.title3).foregroundStyle(.white))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(bridge.account.name).font(.title3.weight(.semibold))
                                Text(bridge.account.email).font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                        Divider()
                        HStack {
                            statBox("النقاط", bridge.account.credits < 0 ? "∞" : "\(bridge.account.credits)")
                            statBox("الخطة", bridge.account.plan.capitalized)
                            statBox("مقاطع", "\(bridge.account.videos)")
                            statBox("عالجت", fmtBytes(bridge.account.bytes))
                        }
                    }
                    .padding(18)
                    .background(Color.gray.opacity(0.08),
                                in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    Button { bridge.signOut() } label: {
                        Text("تسجيل الخروج").fontWeight(.semibold)
                            .frame(maxWidth: .infinity).padding(.vertical, 10)
                    }.secondaryGlass()
                } else {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("سجّل دخولك").font(.title3.weight(.semibold))
                        Text("عشان توصلك نقاطك الأسبوعية المجانية وتجهّز مقاطعك.")
                            .foregroundStyle(.secondary)
                        Button { bridge.showAuth = true } label: {
                            Text("تسجيل الدخول").fontWeight(.semibold)
                                .frame(maxWidth: .infinity).padding(.vertical, 10)
                        }.primaryGlass()
                    }
                    .padding(18)
                    .background(Color.gray.opacity(0.08),
                                in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
            }
            .padding(20).padding(.bottom, 110)
        }
        .background(Color.white)
        .foregroundStyle(.black)
        .onAppear { bridge.refreshAccount() }
    }
    func statBox(_ label: String, _ value: String) -> some View {
        VStack(spacing: 4) {
            Text(value).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity)
    }
}
