import SwiftUI
import WebKit
import UniformTypeIdentifiers

// MARK: - Liquid Glass helpers (real iOS 26 glass, material fallback before)

let lime = Color(red: 0.78, green: 0.95, blue: 0.20)

struct GlassCard: ViewModifier {
    var radius: CGFloat = 28
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
        } else {
            content
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(Color.black.opacity(0.08), lineWidth: 1))
        }
    }
}
extension View {
    func glassCard(radius: CGFloat = 28) -> some View { modifier(GlassCard(radius: radius)) }
}

struct PrimaryButtonStyle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glassProminent).tint(lime).foregroundStyle(.black)
        } else {
            content.buttonStyle(.borderedProminent).tint(lime).foregroundStyle(.black)
        }
    }
}
struct SecondaryButtonStyle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glass)
        } else {
            content.buttonStyle(.bordered).tint(.black)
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
            VStack(spacing: 0) {
                lime.frame(height: 300)
                Color(white: 0.97)
            }.ignoresSafeArea()
            // hidden engine webview
            BridgeWebView(bridge: bridge).frame(width: 1, height: 1).opacity(0.01)
            Group {
                switch tab {
                case 1: GuideView()
                case 2: AccountView(bridge: bridge)
                case 3: HomeView(bridge: bridge, tab: $tab)
                default: OptimizerView(bridge: bridge)
                }
            }
            VStack {
                Spacer()
                tabBar
                    .padding(.horizontal, 18)
                    .padding(.bottom, 10)
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .preferredColorScheme(.light)
        .sheet(isPresented: $bridge.showAuth) {
            ZStack { Color.white.ignoresSafeArea(); AuthWebView(bridge: bridge) }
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
        let items: [(Int, String, String)] = [
            (0, "المحسّن", "wand.and.stars"),
            (1, "الدليل", "book"),
            (2, "حسابي", "person.crop.circle"),
            (3, "الرئيسية", "house")
        ]
        return HStack(spacing: 4) {
            ForEach(items, id: \.0) { item in
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = item.0 }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: item.2)
                        if tab == item.0 { Text(item.1).fontWeight(.semibold) }
                    }
                    .font(.subheadline)
                    .foregroundStyle(tab == item.0 ? .black : .white)
                    .padding(.horizontal, tab == item.0 ? 16 : 12)
                    .padding(.vertical, 12)
                    .background(tab == item.0 ? lime : Color.clear, in: Capsule())
                }
                .buttonStyle(.plain)
                if item.0 != 3 { Spacer(minLength: 0) }
            }
        }
        .padding(8)
        .background(Color.black, in: Capsule())
        .shadow(color: .black.opacity(0.25), radius: 24, y: 10)
    }
}

// MARK: - Optimizer

struct OptimizerView: View {
    @ObservedObject var bridge: Bridge
    @State private var picking = false
    @State private var method = "hdq"
    @State private var use1080 = false
    @State private var sharing = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("المحسّن").font(.system(size: 38, weight: .bold))
                    Text("جهّز مقطعك وارفعه على تيك توك بجودته الأصلية، حتى 4K و120 فريم.")
                        .foregroundStyle(.secondary)
                }
                creditsPill
                pickCard
                if let info = bridge.info { statsCard(info); modeCard(info); optionsCard(info) }
                if bridge.busy { progressCard }
                if bridge.resultURL != nil { resultCard }
                actionButtons
            }
            .padding(20)
            .padding(.bottom, 90)
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.movie, .video]) { res in
            if case .success(let url) = res { importFile(url) }
        }
        .sheet(isPresented: $sharing) {
            if let u = bridge.resultURL { ShareSheet(items: [u]) }
        }
    }

    var creditsPill: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("رصيدك").font(.subheadline).foregroundStyle(.white.opacity(0.6))
                Spacer()
                if bridge.account.signedIn {
                    Text(bridge.account.name).font(.subheadline).foregroundStyle(.white.opacity(0.8))
                } else {
                    Button("تسجيل الدخول") { bridge.showAuth = true }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(.black)
                        .padding(.horizontal, 14).padding(.vertical, 7)
                        .background(lime, in: Capsule())
                }
            }
            Text(bridge.account.signedIn
                 ? (bridge.account.credits < 0 ? "∞" : "\(bridge.account.credits)")
                 : "—")
                .font(.system(size: 56, weight: .bold)).foregroundStyle(.white)
            Text("نقطة · تتجدد كل اثنين").font(.footnote).foregroundStyle(.white.opacity(0.6))
            ZStack {
                Circle().trim(from: 0.5, to: 1.0)
                    .stroke(Color.white.opacity(0.18), style: StrokeStyle(lineWidth: 14, lineCap: .round))
                Circle().trim(from: 0.5, to: 0.5 + 0.5 * min(1, Double(max(0, bridge.account.credits)) / 100.0))
                    .stroke(lime, style: StrokeStyle(lineWidth: 14, lineCap: .round))
                Text("4K · 120fps").font(.caption.weight(.semibold)).foregroundStyle(.white)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .overlay(Capsule().strokeBorder(Color.white.opacity(0.3), lineWidth: 1))
                    .offset(y: 26)
            }
            .frame(height: 92)
            .padding(.top, 8)
        }
        .padding(22)
        .background(Color.black, in: RoundedRectangle(cornerRadius: 34, style: .continuous))
        .shadow(color: .black.opacity(0.25), radius: 24, y: 12)
    }

    var pickCard: some View {
        Button { picking = true } label: {
            VStack(spacing: 12) {
                Image(systemName: "film.stack").font(.system(size: 40, weight: .light))
                Text(bridge.inputURL == nil ? "اختر الفيديو" : bridge.inputName)
                    .font(.title3.weight(.semibold)).lineLimit(1)
                Text("MP4 أو MOV · من الملفات عشان ما تنقص الجودة")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 34)
        }
        .buttonStyle(.plain)
        .glassCard()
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
            Divider().overlay(Color.black.opacity(0.10))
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
        .glassCard()
    }

    func modeCard(_ i: VideoInfo) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("طريقة التجهيز").font(.headline)
            if #available(iOS 26.0, *) {
                GlassEffectContainer(spacing: 10) { modeButtons(i) }
            } else { modeButtons(i) }
            Text(method == "smooth"
                 ? "نعومة 120 تحفظ كل فريمات مقطعك، بس المدة الظاهرة تكبر ×2–×4 ويطلع بطيء على الكمبيوتر."
                 : "جودة عالية: مدة طبيعية، وأفضل إذا مقطعك فيه صوت ولو خفيف. بدون صوت نستخدم Prism 3.5 ونعلمك.")
                .font(.footnote).foregroundStyle(.secondary)
        }
        .padding(18)
        .glassCard()
    }
    func modeButtons(_ i: VideoInfo) -> some View {
        HStack(spacing: 10) {
            modeButton("جودة عالية", "hdq", enabled: true)
            modeButton("نعومة 120", "smooth", enabled: i.fps >= 45)
        }
    }
    func modeButton(_ title: String, _ m: String, enabled: Bool) -> some View {
        Button {
            if enabled { withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { method = m } }
        } label: {
            Text(title).fontWeight(.semibold)
                .frame(maxWidth: .infinity).padding(.vertical, 13)
                .foregroundStyle(.black)
                .background(method == m ? lime : Color.black.opacity(0.06), in: Capsule())
                .overlay(Capsule().strokeBorder(Color.black.opacity(0.15), lineWidth: 1))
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
                .tint(.black)
                .padding(18)
                .glassCard()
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
            ProgressView(value: Double(bridge.progressPct), total: 100).tint(.black)
        }
        .padding(18)
        .glassCard()
    }

    var resultCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label("جاهز", systemImage: "checkmark.circle.fill").font(.headline)
            Text(bridge.resultNote).font(.subheadline).foregroundStyle(.secondary)
            if #available(iOS 26.0, *) {
                GlassEffectContainer(spacing: 10) { resultButtons }
            } else { resultButtons }
        }
        .padding(18)
        .glassCard()
    }
    var resultButtons: some View {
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

    var actionButtons: some View {
        Button {
            if !bridge.account.signedIn { bridge.showAuth = true; return }
            bridge.process(method: method, use1080: use1080)
        } label: {
            Text(bridge.busy ? "جاري التجهيز…" : "جهّز الفيديو")
                .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 10)
        }
        .primaryGlass()
        .disabled(bridge.info == nil || bridge.busy)
        .opacity(bridge.info == nil ? 0.4 : 1)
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

// MARK: - Home

struct HomeView: View {
    @ObservedObject var bridge: Bridge
    @Binding var tab: Int
    @State private var shareItem: RecentItem?
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Rise").font(.system(size: 38, weight: .bold))
                    Text("ارفع بجودتك الأصلية.").foregroundStyle(.secondary)
                }
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Image(systemName: "bolt.fill")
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
                if #available(iOS 26.0, *) {
                    GlassEffectContainer(spacing: 12) { shortcuts }
                } else { shortcuts }
                Text("آخر المقاطع").font(.headline)
                if bridge.recent.isEmpty {
                    Text("ما جهّزت شيء بعد.").foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(18).glassCard()
                } else {
                    ForEach(bridge.recent) { item in
                        HStack {
                            Image(systemName: "film").font(.title3)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.name).lineLimit(1).fontWeight(.medium)
                                Text("\(fmtBytes(item.size))\(item.res.isEmpty ? "" : " · \(item.res)")")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("حفظ") { shareItem = item }.secondaryGlass()
                        }
                        .padding(16).glassCard(radius: 24)
                    }
                }
            }
            .padding(20).padding(.bottom, 90)
        }
        .sheet(item: $shareItem) { item in ShareSheet(items: [bridge.recentURL(item)]) }
    }
    var shortcuts: some View {
        HStack(spacing: 12) {
            Button { tab = 0 } label: {
                Label("جهّز مقطع", systemImage: "wand.and.stars")
                    .fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 10)
            }.primaryGlass()
            Button { tab = 1 } label: {
                Label("الدليل", systemImage: "book")
                    .fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 10)
            }.secondaryGlass()
        }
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
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("الدليل").font(.system(size: 38, weight: .bold))
                    Text("خمس خطوات وخلصت.").foregroundStyle(.secondary)
                }
                ForEach(Array(steps.enumerated()), id: \.offset) { idx, s in
                    HStack(alignment: .top, spacing: 14) {
                        Text("\(idx + 1)")
                            .font(.headline).frame(width: 34, height: 34)
                            .background(lime, in: Circle()).foregroundStyle(.black)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(s.0).fontWeight(.semibold)
                            Text(s.1).font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(18).glassCard(radius: 24)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("ليش لازم يكون فيه صوت؟").fontWeight(.semibold)
                    Text("التعديل يكون على نهاية الصوت، وهو اللي يخلي تيك توك يعرض ملفك الأصلي. بدون صوت نستخدم Prism 3.5 بداله.")
                        .font(.subheadline).foregroundStyle(.secondary)
                    Text("وش الفرق بين الوضعين؟").fontWeight(.semibold).padding(.top, 6)
                    Text("جودة عالية: مدة طبيعية وهي الموصى بها. نعومة 120: تحفظ كل الفريمات بس المدة الظاهرة تكبر ×4.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(18).glassCard()
            }
            .padding(20).padding(.bottom, 90)
        }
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
                            Image(systemName: "person.crop.circle.fill").font(.system(size: 48))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(bridge.account.name).font(.title3.weight(.semibold))
                                Text(bridge.account.email).font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                        Divider().overlay(Color.black.opacity(0.10))
                        HStack {
                            statBox("النقاط", bridge.account.credits < 0 ? "∞" : "\(bridge.account.credits)")
                            statBox("الخطة", bridge.account.plan.capitalized)
                            statBox("مقاطع", "\(bridge.account.videos)")
                            statBox("عالجت", fmtBytes(bridge.account.bytes))
                        }
                    }
                    .padding(18).glassCard()
                    Button(role: .destructive) { bridge.signOut() } label: {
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
                    .padding(18).glassCard()
                }
            }
            .padding(20).padding(.bottom, 90)
        }
        .onAppear { bridge.refreshAccount() }
    }
    func statBox(_ label: String, _ value: String) -> some View {
        VStack(spacing: 4) {
            Text(value).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity)
    }
}
