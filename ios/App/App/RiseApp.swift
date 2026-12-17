import SwiftUI
import WebKit
import UniformTypeIdentifiers
import AVFoundation
import CoreImage

// MARK: - Liquid Glass helpers (real iOS 26 glass, material fallback before)

// Site identity (risehd.pages.dev / dune.css): black ground, rose "sand"
// accent #d98aa0, light #f2c4cf, deep #a8506d, warm muted text, white pills,
// dark warm cards with a hairline. (Names kept from the previous palette.)
let riseGreen = Color(red: 0.16, green: 0.42, blue: 0.95)          // calm deep-blue accent
let riseGreenDeep = Color(red: 0.05, green: 0.18, blue: 0.55)
let riseSandLight = Color(red: 0.65, green: 0.78, blue: 1.0)        // pale blue
let riseHeroTop = Color.black
let riseHeroBottom = Color(red: 0.03, green: 0.04, blue: 0.07)  // near-black navy ground
let riseCard = Color(red: 0.07, green: 0.09, blue: 0.14)
let riseInk = Color.white
// Secondary text on dark surfaces (site --muted).
let riseMuted = Color.white.opacity(0.65)
// Secondary text on white / rose surfaces.
let riseMutedDark = Color.white.opacity(0.7)
func haptic(_ style: UIImpactFeedbackGenerator.FeedbackStyle = .light) {
    UIImpactFeedbackGenerator(style: style).impactOccurred()
}

/// Real iOS 26 Liquid Glass surface (interactive for buttons), with a
/// material fallback on older systems. Used for every button, card and bar.
struct GlassSurface<S: InsettableShape>: ViewModifier {
    var shape: S
    var tint: Color? = nil
    var interactive = true
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(
                interactive
                    ? (tint.map { Glass.regular.tint($0).interactive() } ?? Glass.regular.interactive())
                    : (tint.map { Glass.regular.tint($0) } ?? Glass.regular),
                in: shape)
        } else {
            content
                .background {
                    shape.fill(tint?.opacity(0.9) ?? Color.white.opacity(0.14))
                        .background(.ultraThinMaterial, in: shape)
                }
                .overlay(shape.strokeBorder(Color.white.opacity(0.18), lineWidth: 1))
        }
    }
}
extension View {
    func glassSurface<S: InsettableShape>(_ shape: S, tint: Color? = nil,
                                interactive: Bool = true) -> some View {
        modifier(GlassSurface(shape: shape, tint: tint, interactive: interactive))
    }
}

struct GlassCard: ViewModifier {
    var radius: CGFloat = 20
    func body(content: Content) -> some View {
        content.glassSurface(RoundedRectangle(cornerRadius: radius, style: .continuous),
                             interactive: false)
    }
}
extension View {
    func glassCard(radius: CGFloat = 20) -> some View { modifier(GlassCard(radius: radius)) }
}

struct PrimaryButtonStyle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glassProminent).tint(riseGreen).foregroundStyle(.primary)
        } else {
            content.buttonStyle(.borderedProminent).tint(riseGreen).foregroundStyle(.primary)
        }
    }
}
struct SecondaryButtonStyle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glass).foregroundStyle(.primary)
        } else {
            content.buttonStyle(.bordered).tint(.primary)
        }
    }
}
struct TabGlass: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        } else {
            content.background(.ultraThinMaterial,
                               in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .strokeBorder(Color.black.opacity(0.07), lineWidth: 1))
        }
    }
}
/// GlassEffectContainer on iOS 26 so neighbouring glass elements blend and
/// morph together; plain grouping on older systems.
struct GlassGroup<Content: View>: View {
    var spacing: CGFloat = 8
    @ViewBuilder var content: Content
    var body: some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
    }
}

extension View {
    func primaryGlass() -> some View { modifier(PrimaryButtonStyle()) }
    func secondaryGlass() -> some View { modifier(SecondaryButtonStyle()) }
}

/// Visible press feedback for the big clip card / choose button.
struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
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

/// Registered on the configuration before WKWebView creation; forwards to Bridge.
final class BridgeSchemeHandler: NSObject, WKURLSchemeHandler {
    static let shared = BridgeSchemeHandler()
    weak var bridge: Bridge?
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        bridge?.serve(task)
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class Bridge: NSObject, ObservableObject, WKScriptMessageHandler {
    @Published var ready = false
    @Published var account = AccountState()
    @Published var accountKnown = false   // false until the first account reply: "checking" state
    @Published var accountSlow = false    // checking took too long: offer retry
    @Published var info: VideoInfo?
    @Published var analysing = false      // picked a file, engine has not answered yet
    @Published var busy = false
    @Published var progressStep = ""
    @Published var progressPct = 0
    @Published var resultURL: URL?
    @Published var resultNote = ""
    @Published var alertText: String?
    @Published var inlineError: String?   // engine/bridge errors, shown as a card in the sheet
    @Published var showAuth = false
    @Published var authMsg = ""
    @Published var authBusy = false
    @Published var recent: [RecentItem] = []
    @Published var thumb: UIImage?
    @Published var bgColors: [Color] = [Color(red:0.04,green:0.10,blue:0.28), Color(red:0.06,green:0.16,blue:0.38), Color(red:0.02,green:0.03,blue:0.06)]

    var inputURL: URL?
    var inputName = "video.mp4"
    private var chunkTotal = 0
    private var chunkReceived = 0
    private var chunkHandle: FileHandle?
    private var chunkTmp: URL?
    private var analyseTimer: Timer?
    private var processTimer: Timer?
    let webView: WKWebView

    override init() {
        let cfg = WKWebViewConfiguration()
        let ucc = WKUserContentController()
        cfg.userContentController = ucc
        // Scheme handlers MUST be registered before the WKWebView is created,
        // otherwise capacitor:// loads fail silently and the account check
        // (and the whole engine bridge) never answers.
        cfg.setURLSchemeHandler(BridgeSchemeHandler.shared, forURLScheme: "capacitor")
        cfg.setURLSchemeHandler(BridgeSchemeHandler.shared, forURLScheme: "risefile")
        webView = WKWebView(frame: .zero, configuration: cfg)
        super.init()
        ucc.add(self, name: "rise")
        BridgeSchemeHandler.shared.bridge = self
        webView.isOpaque = false
        webView.backgroundColor = .black
        loadBridge()
        loadRecent()
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
            guard let self, !self.accountKnown else { return }
            self.accountSlow = true
            self.accountKnown = true   // show signed-out UI + login button, never hang
        }
    }

    func makeThumb(_ url: URL) {
        Task.detached(priority: .userInitiated) {
            let asset = AVURLAsset(url: url)
            let gen = AVAssetImageGenerator(asset: asset)
            gen.appliesPreferredTrackTransform = true
            gen.maximumSize = CGSize(width: 720, height: 720)
            guard let cg = try? gen.copyCGImage(at: CMTime(seconds: 0.5, preferredTimescale: 600), actualTime: nil) else { return }
            let img = UIImage(cgImage: cg)
            // average colour of top/bottom halves for the dynamic background
            func avg(_ rect: CGRect) -> Color {
                let ci = CIImage(cgImage: cg).cropped(to: rect)
                let f = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ci, kCIInputExtentKey: CIVector(cgRect: rect)])!
                var px = [UInt8](repeating: 0, count: 4)
                CIContext().render(f.outputImage!, toBitmap: &px, rowBytes: 4, bounds: CGRect(x:0,y:0,width:1,height:1), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
                let r=Double(px[0])/255, g=Double(px[1])/255, b=Double(px[2])/255
                let grey=(r+g+b)/3  // desaturate + darken for a calm backdrop
                return Color(red: (r*0.55+grey*0.45)*0.55, green: (g*0.55+grey*0.45)*0.55, blue: (b*0.55+grey*0.45)*0.6)
            }
            let w = CGFloat(cg.width), h = CGFloat(cg.height)
            let top = avg(CGRect(x:0,y:h/2,width:w,height:h/2))
            let bot = avg(CGRect(x:0,y:0,width:w,height:h/2))
            await MainActor.run { [weak self] in
                withAnimation(.easeInOut(duration: 0.8)) {
                    self?.thumb = img
                    self?.bgColors = [top, bot, Color.black]
                }
            }
        }
    }
    func loadBridge() {
        webView.load(URLRequest(url: URL(string: "capacitor://localhost/native.html")!))
    }
    func js(_ code: String) {
        webView.evaluateJavaScript(code) { [weak self] _, err in
            if err != nil { self?.loadBridge() }  // bridge page died: reload it
        }
    }
    func handleAuthURL(_ url: URL) {
        // risehd://auth#access_token=... from Google / email link
        var target = "capacitor://localhost/native.html?auth=1"
        if let q = url.query, !q.isEmpty { target += "&" + q }
        if let f = url.fragment, !f.isEmpty { target += "#" + f }
        if let u = URL(string: target) { webView.load(URLRequest(url: u)) }
        showAuth = false
    }
    func refreshAccount() { js("RiseNative.account()") }
    func signInGoogle() { authBusy = true; authMsg = "جاري التحويل إلى Google…"; js("RiseNative.signInGoogle()") }
    func signInEmail(_ email: String) {
        authBusy = true; authMsg = "جاري إرسال رابط الدخول…"
        let safe = email.replacingOccurrences(of: "'", with: "").replacingOccurrences(of: "\\", with: "")
        js("RiseNative.signInEmail('\(safe)')")
    }
    func cancelAnalyse() {
        analysing = false; analyseTimer?.invalidate()
    }
    func signOut() { js("RiseNative.signOut()") }
    func deleteAccount() { js("RiseNative.deleteAccount()") }

    func analyse(url: URL, name: String) {
        if busy { return }
        inputURL = url; inputName = name
        info = nil; resultURL = nil; resultNote = ""; inlineError = nil
        analysing = true
        analyseTimer?.invalidate()
        analyseTimer = Timer.scheduledTimer(withTimeInterval: 90, repeats: false) { [weak self] _ in
            guard let self, self.analysing else { return }
            self.analysing = false
            self.inlineError = "طوّل فحص المقطع — جرّب مقطعًا أصغر أو أعد المحاولة"
            self.loadBridge()
        }
        makeThumb(url)
        let safe = name.replacingOccurrences(of: "'", with: "")
        js("RiseNative.analyse('\(safe)')")
    }
    func process(method: String, use1080: Bool) {
        if busy || analysing { return }
        busy = true; progressPct = 0; progressStep = "جاري التجهيز…"; inlineError = nil
        chunkTotal = 0; chunkReceived = 0
        let tmp = FileManager.default.temporaryDirectory
            .appendingPathComponent("rise-out-\(UUID().uuidString).mp4")
        FileManager.default.createFile(atPath: tmp.path, contents: nil)
        chunkTmp = tmp
        chunkHandle = try? FileHandle(forWritingTo: tmp)
        armProcessWatchdog()
        js("RiseNative.process('\(method)', \(use1080))")
    }

    func armProcessWatchdog() {
        processTimer?.invalidate()
        processTimer = Timer.scheduledTimer(withTimeInterval: 240, repeats: false) { [weak self] _ in
            guard let self, self.busy else { return }
            self.busy = false
            self.inlineError = "طوّل التجهيز وانقطع — نقاطك ترجع تلقائيًا إن خُصمت، جرّب مرة ثانية"
            self.loadBridge()
        }
    }

    // Serve bundled www/ over capacitor:// and the picked video over risefile://
    func serve(_ task: WKURLSchemeTask) {
        guard let url = task.request.url else { task.didFailWithError(URLError(.badURL)); return }
        if url.scheme == "risefile" {
            // Stream in slices: loading a multi-GB clip into RAM crashes the app.
            guard let f = inputURL, let handle = try? FileHandle(forReadingFrom: f),
                  let size = (try? FileManager.default.attributesOfItem(atPath: f.path))?[.size] as? NSNumber else {
                task.didFailWithError(URLError(.fileDoesNotExist)); return
            }
            task.didReceive(URLResponse(url: url, mimeType: "video/mp4",
                                        expectedContentLength: size.intValue, textEncodingName: nil))
            // Stream off the main thread: a synchronous read loop froze the
            // whole UI (taps stopped responding) on large clips.
            DispatchQueue.global(qos: .userInitiated).async {
                while true {
                    let chunk = handle.readData(ofLength: 4 * 1024 * 1024)
                    if chunk.isEmpty { break }
                    DispatchQueue.main.sync { task.didReceive(chunk) }
                }
                try? handle.close()
                DispatchQueue.main.async { task.didFinish() }
            }
            return
        }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/native.html" }
        let rel = String(path.dropFirst())
        guard !rel.contains(".."),
              let base = Bundle.main.resourceURL?.appendingPathComponent("public"),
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
                self.accountKnown = true; self.accountSlow = false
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
                self.analysing = false
                self.analyseTimer?.invalidate()
            case "progress":
                self.progressStep = body["step"] as? String ?? ""
                self.progressPct = body["pct"] as? Int ?? 0
                if self.busy { self.armProcessWatchdog() }
            case "chunk":
                if let total = body["total"] as? Int,
                   let b64 = body["data"] as? String, let d = Data(base64Encoded: b64) {
                    self.chunkTotal = total
                    self.chunkHandle?.write(d)   // stream to disk, never hold the file in RAM
                    self.chunkReceived += 1
                }
            case "done":
                self.busy = false; self.progressPct = 100; self.inlineError = nil
                self.processTimer?.invalidate()
                try? self.chunkHandle?.close(); self.chunkHandle = nil
                let expected = (body["size"] as? NSNumber)?.intValue ?? 0
                let got = self.chunkTmp.flatMap {
                    (try? FileManager.default.attributesOfItem(atPath: $0.path))?[.size] as? NSNumber
                }?.intValue ?? 0
                guard self.chunkTotal > 0, self.chunkReceived == self.chunkTotal,
                      expected == 0 || got == expected, let tmp = self.chunkTmp else {
                    self.inlineError = "وصل الملف ناقصًا — جرّب التجهيز مرة ثانية"
                    return
                }
                let base = (self.inputName as NSString).deletingPathExtension
                let stamp = Int(Date().timeIntervalSince1970)
                let name = base + "_rise_\(stamp).mp4"
                let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                    .appendingPathComponent("Recent", isDirectory: true)
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let out = dir.appendingPathComponent(name)
                do { try FileManager.default.moveItem(at: tmp, to: out) }
                catch {
                    self.inlineError = "تعذّر حفظ النتيجة على الجهاز — تأكد من المساحة المتاحة"
                    return
                }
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
                    size: Double(got), res: res, ts: Date().timeIntervalSince1970), at: 0)
                for old in self.recent.dropFirst(8) {
                    try? FileManager.default.removeItem(at: self.recentURL(old))
                }
                self.recent = Array(self.recent.prefix(8))
                self.saveRecent(); self.refreshAccount()
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "authURL":
                self.authBusy = false
                if let u = (body["url"] as? String).flatMap(URL.init(string:)) {
                    UIApplication.shared.open(u)
                }
            case "authMsg":
                self.authBusy = false
                self.authMsg = body["message"] as? String ?? ""
            case "needSignIn":
                self.busy = false; self.analysing = false; self.showAuth = true
                self.processTimer?.invalidate()
            case "error":
                self.busy = false; self.analysing = false
                self.analyseTimer?.invalidate(); self.processTimer?.invalidate()
                let msg = body["message"] as? String ?? "صار خطأ"
                if body["scope"] as? String == "account" { self.alertText = msg }
                else { self.inlineError = msg }
            case "accountDeleted":
                self.account = AccountState(); self.showAuth = false
                self.alertText = "انحذف حسابك وبياناتك."
            default: break
            }
        }
    }

    private var recentKey: String { "rise.recent.v1" }
    func loadRecent() {
        if let d = UserDefaults.standard.data(forKey: recentKey),
           let list = try? JSONDecoder().decode([RecentItem].self, from: d) {
            recent = list.filter { FileManager.default.fileExists(atPath: recentURL($0).path) }
            if recent.count != list.count { saveRecent() }
        }
    }
    func saveRecent() {
        if let d = try? JSONEncoder().encode(recent) { UserDefaults.standard.set(d, forKey: recentKey) }
    }
    func recentURL(_ item: RecentItem) -> URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Recent").appendingPathComponent(item.name)
    }
    func removeRecent(_ item: RecentItem) {
        try? FileManager.default.removeItem(at: recentURL(item))
        recent.removeAll { $0.id == item.id }
        saveRecent()
    }
}

struct BridgeWebView: UIViewRepresentable {
    let bridge: Bridge
    func makeUIView(context: Context) -> WKWebView { bridge.webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
/// Native sign-in sheet. Previously the hidden bridge WKWebView was moved
/// into the sheet, which could render blank / 1x1 — sign-in "did not show".
/// The form is SwiftUI now; only the OAuth/email calls go through the bridge.
struct AuthView: View {
    @ObservedObject var bridge: Bridge
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(red:0.04,green:0.09,blue:0.22), riseHeroBottom],
                           startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Spacer()
                    Button { dismiss() } label: {
                        Image(systemName: "xmark").font(.body.weight(.semibold))
                            .foregroundStyle(.white).frame(width: 44, height: 44)
                            .glassSurface(Circle()).contentShape(Circle())
                    }.buttonStyle(.plain).accessibilityLabel("إغلاق تسجيل الدخول")
                }
                Image(systemName: "person.crop.circle.badge.plus")
                    .font(.system(size: 44)).foregroundStyle(riseSandLight)
                Text("تسجيل الدخول").font(.largeTitle.bold()).foregroundStyle(.white)
                Text("سجّل دخولك عشان توصلك نقاطك الأسبوعية المجانية وتجهّز مقاطعك. بدون كلمة مرور.")
                    .font(.subheadline).foregroundStyle(riseMuted)
                Button { haptic(); bridge.signInGoogle() } label: {
                    Label("المتابعة عبر Google", systemImage: "globe")
                        .font(.headline).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 52)
                        .glassSurface(Capsule(), tint: riseGreen).contentShape(Capsule())
                }.buttonStyle(PressableStyle()).disabled(bridge.authBusy)
                HStack(spacing: 12) {
                    Rectangle().fill(Color.white.opacity(0.15)).frame(height: 1)
                    Text("أو").foregroundStyle(riseMuted)
                    Rectangle().fill(Color.white.opacity(0.15)).frame(height: 1)
                }
                TextField("you@email.com", text: $email)
                    .keyboardType(.emailAddress).textContentType(.emailAddress)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                    .padding(16).foregroundStyle(.white)
                    .glassSurface(RoundedRectangle(cornerRadius: 18, style: .continuous), interactive: false)
                    .environment(\.layoutDirection, .leftToRight)
                Button {
                    let v = email.trimmingCharacters(in: .whitespaces)
                    if v.contains("@") && v.contains(".") { haptic(); bridge.signInEmail(v) }
                    else { bridge.authMsg = "اكتب بريدًا صحيحًا أولًا" }
                } label: {
                    Text("أرسل لي رابط الدخول").font(.headline).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 52)
                        .glassSurface(Capsule()).contentShape(Capsule())
                }.buttonStyle(PressableStyle()).disabled(bridge.authBusy)
                if bridge.authBusy { ProgressView().tint(riseGreen).frame(maxWidth: .infinity) }
                if !bridge.authMsg.isEmpty {
                    Text(bridge.authMsg).font(.subheadline).foregroundStyle(riseSandLight)
                        .multilineTextAlignment(.center).frame(maxWidth: .infinity)
                }
                Spacer()
                HStack(spacing: 18) {
                    legal("سياسة الخصوصية", "https://risehd.pages.dev/privacy")
                    legal("الشروط", "https://risehd.pages.dev/terms")
                    legal("الدعم", "https://risehd.pages.dev/guide")
                }.frame(maxWidth: .infinity)
            }
            .padding(24)
        }
        .preferredColorScheme(.dark)
    }
    func legal(_ t: String, _ u: String) -> some View {
        Button(t) { if let url = URL(string: u) { UIApplication.shared.open(url) } }
            .font(.footnote).foregroundStyle(riseMuted).frame(minHeight: 44)
    }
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

struct RecentThumb: View {
    let url: URL
    @State private var img: UIImage?
    var body: some View {
        ZStack {
            if let img {
                Image(uiImage: img).resizable().scaledToFill()
            } else {
                LinearGradient(colors: [riseGreen, riseGreenDeep],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            }
            Image(systemName: "play.fill").font(.caption).foregroundStyle(.white)
                .shadow(color: .black.opacity(0.5), radius: 4)
        }
        .frame(width: 64, height: 44)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .task {
            let u = url
            let thumb = await Task.detached(priority: .utility) { () -> UIImage? in
                let gen = AVAssetImageGenerator(asset: AVURLAsset(url: u))
                gen.appliesPreferredTrackTransform = true
                gen.maximumSize = CGSize(width: 192, height: 192)
                guard let cg = try? gen.copyCGImage(
                    at: CMTime(seconds: 0.5, preferredTimescale: 600), actualTime: nil)
                else { return nil }
                return UIImage(cgImage: cg)
            }.value
            img = thumb
        }
        .accessibilityHidden(true)
    }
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
    @State private var tab: Int = {
        // Screenshot automation: -riseTab <0...3>
        let a = ProcessInfo.processInfo.arguments
        if let i = a.firstIndex(of: "-riseTab"), i + 1 < a.count { return Int(a[i + 1]) ?? 0 }
        return 0
    }()
    var body: some View {
        ZStack {
            riseHeroBottom.ignoresSafeArea()
            BridgeWebView(bridge: bridge).frame(width: 1, height: 1).opacity(0.01)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            // Apple's native tab bar: on iOS 26 this is the real Liquid Glass
            // tab bar (merged floating glass, morphing selection) — no custom bar.
            TabView(selection: $tab) {
                MainView(bridge: bridge, tab: $tab)
                    .tabItem { Label("تجهيز", systemImage: "wand.and.stars") }
                    .tag(0)
                GuideView(tab: $tab)
                    .tabItem { Label("الدليل", systemImage: "book.fill") }
                    .tag(1)
                AccountView(bridge: bridge)
                    .tabItem { Label("حسابي", systemImage: "person.crop.circle.fill") }
                    .tag(2)
                HomeView(bridge: bridge, tab: $tab)
                    .tabItem { Label("نظرة عامة", systemImage: "chart.bar.fill") }
                    .tag(3)
            }
            .tint(riseGreen)
        }
        .onOpenURL { url in
            if url.scheme == "risehd" { bridge.handleAuthURL(url) }
        }
        .preferredColorScheme(.dark)
        .environment(\.layoutDirection, .rightToLeft)
        .dynamicTypeSize(.xSmall ... .accessibility2)
        .sheet(isPresented: $bridge.showAuth) {
            AuthView(bridge: bridge)
                .environment(\.layoutDirection, .rightToLeft)
                .onDisappear {
                    bridge.refreshAccount()
                    if let u = bridge.inputURL, !bridge.busy, bridge.info == nil {
                        let name = bridge.inputName
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                            bridge.analyse(url: u, name: name)
                        }
                    }
                }
        }
        .onAppear {
            // Screenshot automation: -riseAuth 1 opens sign-in on launch.
            if ProcessInfo.processInfo.arguments.contains("-riseAuth") {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { bridge.showAuth = true }
            }
        }
        .alert("تنبيه", isPresented: Binding(
            get: { bridge.alertText != nil },
            set: { if !$0 { bridge.alertText = nil } })) {
            Button("تمام", role: .cancel) {}
        } message: { Text(bridge.alertText ?? "") }
    }
}

// MARK: - Main (dune hero + dark quality card + dark sheet, site identity)

/// Site hero identity inside the app: RISE wordmark over the dunes plus the
/// site's stat row (4K / 120fps / 100% / 12.45 Mbps), sized for a phone.
struct SiteHeroMark: View {
    var body: some View {
        VStack(spacing: 10) {
            Image("RiseWordmark").resizable().scaledToFit()
                .frame(height: 44)
                .shadow(color: .black.opacity(0.45), radius: 14, y: 4)
            HStack(spacing: 0) {
                siteStat("4K", "أقصى دقة")
                siteStat("120fps", "الفريمات محفوظة")
                siteStat("100%", "على جهازك")
                siteStat("12.45", "Mbps على تيك توك")
            }
            .padding(.vertical, 10).padding(.horizontal, 6)
            .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous),
                          tint: .black.opacity(0.45), interactive: false)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Rise، حتى 4K و120 فريم، المعالجة على جهازك")
    }
    func siteStat(_ v: String, _ l: String) -> some View {
        VStack(spacing: 1) {
            Text(v).font(.subheadline.weight(.bold)).foregroundStyle(.primary)
                .lineLimit(1).minimumScaleFactor(0.7)
            Text(l).font(.caption2).foregroundStyle(riseSandLight)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
    }
}

struct MainView: View {
    @ObservedObject var bridge: Bridge
    @Binding var tab: Int
    @State private var picking = false
    @State private var method = "hdq"
    @State private var use1080 = false
    @State private var sharing = false
    @State private var shareItem: RecentItem?
    @State private var filter = 0
    @State private var expanded = false
    @State private var hideBalance = false

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(spacing: 0) {
                hero
                whiteSheet
            }
        }
        .refreshable { bridge.refreshAccount() }
        .scrollContentBackground(.hidden)
        .background { dynamicBG }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.movie, .video, .mpeg4Movie, .quickTimeMovie]) { res in
            if case .success(let url) = res { importFile(url) }
        }
        .sheet(isPresented: $sharing) {
            if let u = bridge.resultURL { ShareSheet(items: [u]) }
        }
        .sheet(item: $shareItem) { item in ShareSheet(items: [bridge.recentURL(item)]) }
    }

    // MARK: Black hero (compact)

    // Background colour follows the picked clip: blurred thumbnail over a
    // gradient of its own average colours (default calm navy).
    var dynamicBG: some View {
        ZStack {
            LinearGradient(colors: bridge.bgColors, startPoint: .top, endPoint: .bottom)
            if let t = bridge.thumb {
                Image(uiImage: t).resizable().scaledToFill()
                    .blur(radius: 60).opacity(0.55)
            }
            LinearGradient(colors: [.clear, Color.black.opacity(0.55), riseHeroBottom],
                           startPoint: .init(x: 0.5, y: 0.35), endPoint: .bottom)
        }
        .ignoresSafeArea()
        .animation(.easeInOut(duration: 0.8), value: bridge.thumb != nil)
    }

    var hero: some View {
        VStack(spacing: 18) {
            HStack {
                Button {
                    if bridge.account.signedIn {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 2 }
                    } else { bridge.showAuth = true }
                } label: {
                    Group {
                        if bridge.account.signedIn, let first = bridge.account.name.first {
                            Text(String(first)).font(.headline)
                        } else { Image(systemName: "person.fill") }
                    }
                    .foregroundStyle(.white)
                    .frame(width: 48, height: 48)
                    .glassSurface(Circle(), tint: riseGreen.opacity(0.7))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(bridge.account.signedIn ? "حسابي" : "تسجيل الدخول")
                Spacer()
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 1 }
                } label: {
                    Image(systemName: "book.fill")
                        .foregroundStyle(.white)
                        .frame(width: 48, height: 48)
                        .glassSurface(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("الدليل")
            }

            // Segmented glass pill: مقاطعي / التقدم
            GlassGroup(spacing: 0) {
                HStack(spacing: 0) {
                    segment("مقاطعي", active: true) { haptic() }
                    segment("التقدم", active: false) {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 3 }
                    }
                }
                .padding(5)
                .glassSurface(Capsule(), interactive: false)
            }
            .frame(maxWidth: 300)

            clipCard
            Button {
                haptic()
                if bridge.busy { bridge.alertText = "التجهيز شغال الحين — انتظر يخلص"; return }
                if bridge.analysing { bridge.cancelAnalyse() }
                picking = true
            } label: {
                Label(bridge.inputURL == nil ? "اختر مقطعًا من الملفات" : "غيّر المقطع",
                      systemImage: "folder.fill")
                    .font(.headline).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .glassSurface(Capsule(), tint: riseGreen).contentShape(Capsule())
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel("اختر مقطعًا من الملفات")
            balanceRow
            qualityCard
        }
        .padding(.horizontal, 20)
        .padding(.top, 10)
        .padding(.bottom, 26)
    }

    func segment(_ title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.subheadline.weight(.semibold))
                .foregroundStyle(active ? Color.white : Color.white.opacity(0.75))
                .frame(maxWidth: .infinity, minHeight: 40)
                .background { if active { Capsule().fill(Color.white.opacity(0.28)) } }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    // Big clip card like the reference: image, نشط badge, title, meta, متابعة.
    var clipCard: some View {
        Button {
            haptic()
            if bridge.busy { bridge.alertText = "التجهيز شغال الحين — انتظر يخلص أو أغلق التطبيق للإلغاء"; return }
            if bridge.analysing { bridge.cancelAnalyse() }
            picking = true
        } label: {
            ZStack(alignment: .bottom) {
                Group {
                    if let t = bridge.thumb {
                        Image(uiImage: t).resizable().scaledToFill()
                    } else {
                        LinearGradient(colors: [Color(red:0.10,green:0.28,blue:0.62),
                                                Color(red:0.05,green:0.16,blue:0.42),
                                                Color(red:0.02,green:0.05,blue:0.16)],
                                       startPoint: .top, endPoint: .bottom)
                    }
                }
                .frame(height: 300)
                .clipped()
                LinearGradient(colors: [.clear, Color.black.opacity(0.45)],
                               startPoint: .center, endPoint: .bottom)
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(bridge.info == nil ? "اختر مقطعك" : "نشط")
                            .font(.caption.weight(.bold)).foregroundStyle(.black)
                            .padding(.horizontal, 12).padding(.vertical, 5)
                            .background(Color.white, in: Capsule())
                        Spacer()
                        if bridge.account.signedIn {
                            Text(bridge.account.credits < 0 ? "∞" : "\(bridge.account.credits) نقطة")
                                .font(.caption.weight(.bold)).foregroundStyle(.black)
                                .padding(.horizontal, 12).padding(.vertical, 5)
                                .background(Color.white, in: Capsule())
                        }
                    }
                    Spacer()
                    Text(bridge.analysing ? "جاري الفحص…" : "جهّز مقطعك")
                        .font(.system(size: 34, weight: .bold)).foregroundStyle(.white)
                    HStack(spacing: 14) {
                        Label(bridge.info.map { "\($0.width)×\($0.height)" } ?? "4K",
                              systemImage: "rectangle.inset.filled")
                        Label(bridge.info.map { "\(Int($0.fps.rounded()))fps" } ?? "120fps",
                              systemImage: "gauge.with.dots.needle.67percent")
                        Label(bridge.info.map { fmtDur($0.duration) } ?? "—",
                              systemImage: "clock")
                    }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                    HStack {
                        Text(bridge.inputURL == nil ? "اضغط لاختيار مقطع" : bridge.inputName)
                            .font(.footnote).foregroundStyle(.white.opacity(0.85))
                            .lineLimit(1).truncationMode(.middle)
                        Spacer()
                        HStack(spacing: 3) {
                            Text("متابعة").font(.subheadline.weight(.semibold))
                            Image(systemName: "chevron.left").font(.caption.weight(.bold))
                        }
                        .foregroundStyle(.white)
                    }
                }
                .padding(18)
                .frame(height: 300)
            }
            .clipShape(RoundedRectangle(cornerRadius: 32, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 32, style: .continuous)
                .strokeBorder(Color.white.opacity(0.25), lineWidth: 1))
            .shadow(color: .black.opacity(0.35), radius: 24, y: 12)
            .contentShape(RoundedRectangle(cornerRadius: 32, style: .continuous))
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(bridge.inputURL == nil ? "اختر مقطعًا من الملفات" : "تغيير المقطع")
    }

    @ViewBuilder
    var balanceRow: some View {
        if !bridge.accountKnown {
            HStack(spacing: 10) {
                ProgressView().tint(riseGreen)
                Text("جاري التحقق من حسابك…")
                    .font(.subheadline).foregroundStyle(riseMuted)
                Spacer(minLength: 0)
                Button { bridge.showAuth = true } label: {
                    Text("تسجيل الدخول").font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 16).frame(minHeight: 44)
                        .glassSurface(Capsule(), tint: riseGreen)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("تسجيل الدخول")
            }
            .frame(minHeight: 44)
        } else if bridge.account.signedIn {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("رصيدك").font(.subheadline).foregroundStyle(riseMuted)
                Text(hideBalance ? "••"
                     : (bridge.account.credits < 0 ? "غير محدود" : "\(bridge.account.credits)"))
                    .font(.system(.largeTitle, design: .rounded).weight(.bold))
                    .foregroundStyle(.primary)
                if !hideBalance && bridge.account.credits >= 0 {
                    Text("مقطعًا").font(.headline).foregroundStyle(riseMuted)
                }
                Spacer(minLength: 0)
                Button { withAnimation { hideBalance.toggle() } } label: {
                    Image(systemName: hideBalance ? "eye.slash" : "eye")
                        .foregroundStyle(riseMuted)
                        .frame(width: 44, height: 44)
                        .glassSurface(Circle())
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(hideBalance ? "إظهار الرصيد" : "إخفاء الرصيد")
                Text(bridge.account.plan.capitalized)
                    .font(.caption.weight(.semibold)).foregroundStyle(.primary)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .glassSurface(Capsule(), tint: riseGreen.opacity(0.55))
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(hideBalance ? "الرصيد مخفي"
                : "رصيدك \(bridge.account.credits < 0 ? "غير محدود" : "\(bridge.account.credits) مقطعًا")، الخطة \(bridge.account.plan)")
        } else {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("غير مسجّل").font(.headline).foregroundStyle(.primary)
                    Text("سجّل دخولك عشان توصلك نقاطك المجانية.")
                        .font(.caption).foregroundStyle(riseMuted)
                }
                Spacer(minLength: 0)
                Button { bridge.showAuth = true } label: {
                    Text("تسجيل الدخول").font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 44)
                        .glassSurface(Capsule(), tint: riseGreen)
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: White quality card (short, real numbers)

    var qualityCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(bridge.info == nil ? "جودة مقاطعك" : "مقطعك الحالي")
                    .font(.headline).foregroundStyle(.primary)
                Spacer()
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 3 }
                } label: {
                    HStack(spacing: 2) {
                        Text("عرض الكل").font(.subheadline.weight(.medium))
                        Image(systemName: "chevron.left").font(.caption.weight(.bold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .glassSurface(Capsule(), tint: riseGreen)
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("عرض كل الإحصائيات")
            }
            HStack(alignment: .top, spacing: 0) {
                if let i = bridge.info {
                    qualityStat("الدقة", i.width > 0 ? "\(i.width)×\(i.height)" : "—")
                    qualityStat("الفريمات", i.fps > 0 ? "\(Int(i.fps.rounded()))" : "—")
                    qualityStat("التكلفة", "\(i.cost) نقطة")
                } else {
                    qualityStat("جهّزت", "\(bridge.account.videos) مقطعًا")
                    qualityStat("عالجت", fmtBytes(bridge.account.bytes))
                    qualityStat("الحد الأقصى", "4K · 120")
                }
            }
            qualityBars
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 16)
        .glassSurface(RoundedRectangle(cornerRadius: 24, style: .continuous),
                      tint: riseCard.opacity(0.92), interactive: false)
        .shadow(color: .black.opacity(0.07), radius: 14, y: 4)
    }

    func qualityStat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value).font(.title3.weight(.bold)).foregroundStyle(.primary)
                .lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption).foregroundStyle(riseMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }

    // Mini bars showing the supported ladder; the lime bar is the current
    // clip's rung (or 4K, the top rung, when no clip is picked yet).
    var qualityBars: some View {
        let labels = ["720p", "1080p", "2K", "4K"]
        let heights: [CGFloat] = [16, 24, 32, 40]
        let active: Int = {
            guard let h = bridge.info?.height, h > 0 else { return 3 }
            switch h {
            case ...720: return 0
            case ...1080: return 1
            case ...1440: return 2
            default: return 3
            }
        }()
        return HStack(alignment: .bottom, spacing: 10) {
            ForEach(0..<4, id: \.self) { i in
                VStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(i == active
                              ? AnyShapeStyle(LinearGradient(
                                    colors: [riseGreen, riseGreenDeep],
                                    startPoint: .top, endPoint: .bottom))
                              : AnyShapeStyle(Color.black.opacity(0.07)))
                        .frame(height: heights[i])
                    Text(labels[i])
                        .font(.caption2.weight(i == active ? .bold : .regular))
                        .foregroundStyle(i == active ? riseSandLight : riseMuted)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bridge.info == nil
            ? "ندعم الجودة حتى 4K"
            : "دقة مقطعك ضمن مستوى \(labels[active])")
    }

    // MARK: Black sheet

    var whiteSheet: some View {
        VStack(alignment: .leading, spacing: 14) {
            Capsule().fill(Color.white.opacity(0.25)).frame(width: 40, height: 5)
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)

            if let err = bridge.inlineError { errorCard(err) }
            if bridge.analysing { analysingCard }
            if let info = bridge.info {
                statsCard(info)
                modeCard(info)
                optionsCard(info)
            }
            if bridge.busy { progressCard }
            if bridge.resultURL != nil { resultCard }
            if bridge.info != nil { processButton }

            HStack {
                Text("آخر المقاطع").font(.title3.weight(.bold))
                if !bridge.recent.isEmpty {
                    Text("\(bridge.recent.count)")
                        .font(.caption.weight(.bold)).foregroundStyle(.white)
                        .padding(.horizontal, 9).padding(.vertical, 3)
                        .glassSurface(Capsule(), tint: riseGreen, interactive: false)
                }
                Spacer()
                if filteredRecent.count > 3 {
                    Button {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                            expanded.toggle()
                        }
                    } label: {
                        Text(expanded ? "عرض أقل" : "عرض الكل")
                            .font(.subheadline.weight(.medium)).foregroundStyle(riseGreen)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(expanded ? "عرض مقاطع أقل" : "عرض كل المقاطع")
                }
            }
            filterRow
            recentList
        }
        .padding(.horizontal, 20)
        .padding(.top, 14)
        .padding(.bottom, 110)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.05, green: 0.06, blue: 0.09).opacity(0.97),
                    in: UnevenRoundedRectangle(
                        cornerRadii: .init(topLeading: 28, bottomLeading: 0,
                                           bottomTrailing: 0, topTrailing: 28),
                        style: .continuous))
        .foregroundStyle(.primary)
    }

    var filterRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            GlassGroup(spacing: 8) {
            HStack(spacing: 8) {
                ForEach(Array(["الكل", "اليوم", "هذا الأسبوع"].enumerated()), id: \.offset) { pair in
                    Button {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                            filter = pair.offset; expanded = false
                        }
                    } label: {
                        Text(pair.element).font(.subheadline.weight(.semibold))
                            .foregroundStyle(filter == pair.offset ? Color.white : Color.primary.opacity(0.8))
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .glassSurface(Capsule(),
                                          tint: filter == pair.offset ? riseGreen : nil)
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("تصفية: \(pair.element)")
                    .accessibilityAddTraits(filter == pair.offset ? .isSelected : [])
                }
            }
            }
        }
    }

    var filteredRecent: [RecentItem] {
        switch filter {
        case 1:
            return bridge.recent.filter {
                Calendar.current.isDateInToday(Date(timeIntervalSince1970: $0.ts))
            }
        case 2:
            let weekAgo = Date().addingTimeInterval(-7 * 24 * 3600)
            return bridge.recent.filter { Date(timeIntervalSince1970: $0.ts) >= weekAgo }
        default:
            return bridge.recent
        }
    }

    var recentList: some View {
        Group {
            if filteredRecent.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "film.stack").font(.system(size: 26, weight: .light))
                        .foregroundStyle(riseSandLight)
                        .frame(width: 64, height: 64)
                        .glassSurface(Circle(), tint: riseGreen.opacity(0.35), interactive: false)
                    Text(bridge.recent.isEmpty ? "ما جهّزت شيء بعد" : "ما فيه مقاطع بهالفترة")
                        .font(.headline)
                    Text(bridge.recent.isEmpty
                         ? "اختر مقطعًا من فوق، جهّزه، وبيظهر هنا جاهزًا للحفظ."
                         : "جرّب «الكل» عشان تشوف كل مقاطعك الجاهزة.")
                        .font(.subheadline).foregroundStyle(riseMuted)
                        .multilineTextAlignment(.center)
                    Button {
                        if bridge.recent.isEmpty {
                            picking = true
                        } else {
                            withAnimation { filter = 0 }
                        }
                    } label: {
                        Text(bridge.recent.isEmpty ? "اختر مقطعًا" : "عرض الكل")
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 18).frame(minHeight: 44)
                    }
                    .primaryGlass()
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 18)
            } else {
                ForEach(expanded ? filteredRecent : Array(filteredRecent.prefix(3))) { item in
                    recentRow(item)
                }
            }
        }
    }

    func recentRow(_ item: RecentItem) -> some View {
        HStack(spacing: 12) {
            Button { shareItem = item } label: {
                HStack(spacing: 12) {
                    RecentThumb(url: bridge.recentURL(item))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                            .truncationMode(.middle)
                        Text("\(fmtBytes(item.size))\(item.res.isEmpty ? "" : " · \(item.res)") · \(Date(timeIntervalSince1970: item.ts).formatted(date: .abbreviated, time: .shortened))")
                            .font(.caption).foregroundStyle(riseMuted)
                    }
                    Spacer(minLength: 0)
                    HStack(spacing: 3) {
                        Image(systemName: "checkmark").font(.caption2.weight(.bold))
                        Text("جاهز").font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(Color.green)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .glassSurface(Capsule(), tint: Color.green.opacity(0.18), interactive: false)
                }
                .foregroundStyle(.primary)
                .padding(.horizontal, 10)
                .frame(minHeight: 60)
                .glassSurface(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(item.name)، جاهز، \(fmtBytes(item.size))\(item.res.isEmpty ? "" : "، \(item.res)")")
            .accessibilityHint("اضغط للحفظ أو المشاركة")
            Menu {
                Button { shareItem = item } label: {
                    Label("حفظ / مشاركة", systemImage: "square.and.arrow.up")
                }
                Button(role: .destructive) { bridge.removeRecent(item) } label: {
                    Label("حذف المقطع", systemImage: "trash")
                }
            } label: {
                Image(systemName: "ellipsis")
                    .foregroundStyle(.primary)
                    .frame(width: 44, height: 44)
                    .glassSurface(Circle())
                    .contentShape(Circle())
            }
            .accessibilityLabel("خيارات \(item.name)")
        }
    }

    // MARK: State cards

    func errorCard(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("صار خطأ", systemImage: "exclamationmark.triangle.fill")
                .font(.headline).foregroundStyle(Color(red: 0.75, green: 0.1, blue: 0.1))
            Text(message).font(.subheadline).foregroundStyle(.primary)
            HStack(spacing: 10) {
                Button { bridge.inlineError = nil; picking = true } label: {
                    Text("اختر مقطعًا آخر").font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 14).frame(minHeight: 44)
                }
                .primaryGlass()
                Button { bridge.inlineError = nil } label: {
                    Text("إغلاق").font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 14).frame(minHeight: 44)
                }
                .secondaryGlass()
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), tint: Color.red.opacity(0.35), interactive: false)
        .background(Color.red.opacity(0.08),
                    in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    var analysingCard: some View {
        HStack(spacing: 12) {
            ProgressView().tint(riseGreen)
            VStack(alignment: .leading, spacing: 2) {
                Text("جاري فحص المقطع…").font(.headline)
                Text(bridge.inputName).font(.caption).foregroundStyle(riseMuted)
                    .lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("جاري فحص المقطع \(bridge.inputName)")
    }

    func stat(_ label: String, _ value: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.headline).lineLimit(1).minimumScaleFactor(0.65)
            Text(label).font(.caption).foregroundStyle(riseMuted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .glassSurface(RoundedRectangle(cornerRadius: 14, style: .continuous), interactive: false)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }

    func statsCard(_ i: VideoInfo) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "film").foregroundStyle(riseGreen)
                Text(bridge.inputName).font(.headline)
                    .lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 0)
                Button { picking = true } label: {
                    Text("تغيير").font(.subheadline.weight(.medium)).foregroundStyle(riseGreen)
                        .padding(.horizontal, 14).frame(minHeight: 44)
                        .glassSurface(Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("تغيير المقطع")
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 76), spacing: 8)], spacing: 8) {
                stat("الدقة", i.width > 0 ? "\(i.width)×\(i.height)" : "—")
                stat("الفريمات", i.fps > 0 ? "\(Int(i.fps.rounded()))" : "—")
                stat("الكوديك", i.codec.isEmpty ? "—" : i.codec)
                stat("المدة", fmtDur(i.duration))
                stat("البتريت", i.bitrate > 0 ? String(format: "%.1f Mbps", i.bitrate / 1e6) : "—")
                stat("عدد الفريمات", i.frames > 0 ? "\(i.frames)" : "—")
                stat("الصوت", i.audio.isEmpty ? "بدون صوت" : i.audio)
                stat("الحجم", fmtBytes(i.size))
            }
            if i.audio.isEmpty {
                Label("بدون صوت: بنستخدم Prism 3.5 — الأفضل تضيف أي صوت ولو خفيف قبل التجهيز.",
                      systemImage: "speaker.slash")
                    .font(.footnote).foregroundStyle(Color.orange)
            }
            if i.size > 300 * 1024 * 1024 {
                Label("ملف كبير — التجهيز ممكن ياخذ وقت ويستهلك ذاكرة. خلّ التطبيق مفتوح.",
                      systemImage: "exclamationmark.triangle")
                    .font(.footnote).foregroundStyle(Color.orange)
            }
            if i.already {
                Label("هالملف مجهّز مسبقًا بـ Prism — اختر النسخة الأصلية.",
                      systemImage: "info.circle")
                    .font(.footnote).foregroundStyle(riseMuted)
            }
            if i.fragmented {
                Label("هالملف مجزّأ — بنعيد بناءه قبل التجهيز.",
                      systemImage: "info.circle")
                    .font(.footnote).foregroundStyle(riseMuted)
            }
        }
    }

    func modeCard(_ i: VideoInfo) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("طريقة التجهيز").font(.headline)
            GlassGroup(spacing: 10) {
            HStack(spacing: 10) {
                modeButton("جودة عالية", "hdq", enabled: true)
                modeButton("نعومة 120", "smooth", enabled: i.fps >= 45)
            }
            }
            Text(method == "smooth"
                 ? "نعومة 120 تحفظ كل فريمات مقطعك، بس المدة الظاهرة تكبر ×2–×4 ويطلع بطيء على الكمبيوتر."
                 : "جودة عالية: مدة طبيعية، وأفضل إذا مقطعك فيه صوت ولو خفيف. بدون صوت نستخدم Prism 3.5 ونعلمك.")
                .font(.footnote).foregroundStyle(riseMuted)
            if i.fps < 45 {
                Text("نعومة 120 تحتاج 45 فريمًا على الأقل — مقطعك \(Int(i.fps.rounded())) فريمًا.")
                    .font(.footnote).foregroundStyle(riseMuted)
            }
        }
    }

    func modeButton(_ title: String, _ m: String, enabled: Bool) -> some View {
        Button {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { method = m }
        } label: {
            Text(title).font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 48)
                .foregroundStyle(method == m ? Color.white : Color.primary.opacity(0.8))
                .glassSurface(Capsule(), tint: method == m ? riseGreen : nil)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(title)
        .accessibilityAddTraits(method == m ? .isSelected : [])
        .accessibilityHint(enabled ? "" : "غير متاحة لهذا المقطع")
    }

    @ViewBuilder
    func optionsCard(_ i: VideoInfo) -> some View {
        if min(i.width, i.height) > 1080 {
            Toggle(isOn: $use1080) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("تحويل إلى 1080p").fontWeight(.semibold)
                    Text("اختياري ومطفأ افتراضيًا — 4K تبقى كما هي بدون تحويل.")
                        .font(.footnote).foregroundStyle(riseMuted)
                }
            }
            .tint(riseGreen)
            .padding(16)
            .frame(minHeight: 44)
            .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
        }
    }

    var progressCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(bridge.progressStep.isEmpty ? "جاري التجهيز…" : bridge.progressStep)
                    .font(.subheadline).lineLimit(1)
                Spacer()
                Text("\(bridge.progressPct)%").fontWeight(.semibold)
            }
            ProgressView(value: Double(bridge.progressPct), total: 100).tint(riseGreen)
            Text("كل التجهيز يصير على جهازك — لا تغلق التطبيق.")
                .font(.caption).foregroundStyle(riseMuted)
        }
        .padding(16)
        .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("جاري التجهيز، \(bridge.progressPct) بالمئة")
    }

    var resultCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("جاهز", systemImage: "checkmark.circle.fill")
                .font(.headline).foregroundStyle(riseGreen)
            Text(bridge.resultNote).font(.subheadline).foregroundStyle(riseMuted)
            VStack(spacing: 10) {
                Button { sharing = true } label: {
                    Label("1 · احفظ في الملفات", systemImage: "square.and.arrow.up")
                        .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44)
                }.primaryGlass()
                Button {
                    if let u = URL(string: "https://www.tiktok.com/tiktokstudio/upload?from=upload") {
                        UIApplication.shared.open(u)
                    }
                } label: {
                    Label("2 · ارفع من TikTok Studio", systemImage: "arrow.up.circle")
                        .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44)
                }.secondaryGlass()
                Button { picking = true } label: {
                    Label("جهّز مقطعًا آخر", systemImage: "plus.circle")
                        .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44)
                }.secondaryGlass()
            }
        }
        .padding(16)
        .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
    }

    var processButton: some View {
        VStack(spacing: 8) {
        Button {
            if !bridge.account.signedIn { bridge.showAuth = true; return }
            haptic(.medium); bridge.process(method: method, use1080: use1080)
        } label: {
            Text(bridge.busy ? "جاري التجهيز…"
                 : (!bridge.account.signedIn ? "سجّل دخولك للتجهيز"
                    : "جهّز الفيديو · \(bridge.info?.cost ?? 0) نقطة"))
                .font(.headline).frame(maxWidth: .infinity, minHeight: 44)
        }
        .primaryGlass()
        .disabled(bridge.busy || bridge.analysing)
        .accessibilityLabel(bridge.busy ? "جاري التجهيز" : "جهّز الفيديو")
        if bridge.account.signedIn && bridge.account.credits >= 0,
           let c = bridge.info?.cost, bridge.account.credits < c {
            Text("نقاطك \(bridge.account.credits) والتجهيز يحتاج \(c) — نقاطك تتجدد أسبوعيًا.")
                .font(.footnote).foregroundStyle(Color.orange)
                .multilineTextAlignment(.center)
        }
        }
    }

    func importFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)-\(url.lastPathComponent)")
        try? FileManager.default.removeItem(at: tmp)
        do {
            try FileManager.default.copyItem(at: url, to: tmp)
            if method == "smooth" { method = "hdq" }
            bridge.analyse(url: tmp, name: url.lastPathComponent)
        } catch {
            bridge.alertText = "تعذّر فتح الملف"
        }
    }
}

struct GlassPill: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular.tint(riseGreen.opacity(0.92)).interactive(), in: Capsule())
        } else {
            content.background(riseGreen, in: Capsule())
                .overlay(Capsule().strokeBorder(Color.white.opacity(0.5), lineWidth: 1))
        }
    }
}


// MARK: - Shared page chrome

struct PageHeader: View {
    let title: String
    let subtitle: String
    let icon: String
    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .font(.title2.weight(.semibold)).foregroundStyle(.white)
                .frame(width: 54, height: 54)
                .glassSurface(RoundedRectangle(cornerRadius: 17, style: .continuous),
                              tint: riseGreen.opacity(0.75), interactive: false)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.largeTitle.bold())
                Text(subtitle).font(.subheadline).foregroundStyle(riseMuted)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Prominent working sign-in card, shown whenever the user is not signed in
/// (including while the account check is still running).
struct SignInCard: View {
    @ObservedObject var bridge: Bridge
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: "person.crop.circle.badge.plus")
                    .font(.title).foregroundStyle(riseSandLight)
                VStack(alignment: .leading, spacing: 2) {
                    Text("غير مسجّل").font(.title3.weight(.semibold))
                    Text("سجّل دخولك عشان توصلك نقاطك الأسبوعية المجانية وتجهّز مقاطعك.")
                        .font(.subheadline).foregroundStyle(riseMuted)
                }
                Spacer(minLength: 0)
            }
            Button { haptic(); bridge.showAuth = true } label: {
                Label("تسجيل الدخول", systemImage: "person.fill.checkmark")
                    .font(.headline).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .glassSurface(Capsule(), tint: riseGreen)
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("تسجيل الدخول")
            Text("عبر Google أو رابط يوصلك على بريدك — بدون كلمة مرور.")
                .font(.caption).foregroundStyle(riseMuted)
                .frame(maxWidth: .infinity, alignment: .center)
        }
        .padding(16)
        .glassSurface(RoundedRectangle(cornerRadius: 22, style: .continuous),
                      tint: riseGreen.opacity(0.22), interactive: false)
    }
}

// MARK: - Home (overview / stats)

struct HomeView: View {
    @ObservedObject var bridge: Bridge
    @Binding var tab: Int
    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                PageHeader(title: "نظرة عامة",
                           subtitle: "ارفع بجودتك الأصلية، حتى 4K و120 فريم.",
                           icon: "chart.bar.fill")
                if bridge.account.signedIn {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                        overviewStat("النقاط المتبقية",
                                     bridge.account.credits < 0 ? "غير محدودة" : "\(bridge.account.credits)",
                                     "bolt.fill")
                        overviewStat("الخطة", bridge.account.plan.capitalized, "crown.fill")
                        overviewStat("مقاطع جهّزتها", "\(bridge.account.videos)", "film.fill")
                        overviewStat("حجم عالجته", fmtBytes(bridge.account.bytes), "internaldrive.fill")
                    }
                } else {
                    SignInCard(bridge: bridge)
                }
                // Quick actions
                HStack(spacing: 10) {
                    Button {
                        haptic()
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 0 }
                    } label: {
                        Label("جهّز مقطعًا", systemImage: "wand.and.stars")
                            .fontWeight(.semibold).foregroundStyle(.white)
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .glassSurface(Capsule(), tint: riseGreen)
                            .contentShape(Capsule())
                    }.buttonStyle(.plain)
                    Button {
                        haptic()
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 1 }
                    } label: {
                        Label("اقرأ الدليل", systemImage: "book.fill")
                            .fontWeight(.semibold).foregroundStyle(.white)
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .glassSurface(Capsule())
                            .contentShape(Capsule())
                    }.buttonStyle(.plain)
                }
                // Recent clips summary
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label("آخر مقاطعك", systemImage: "film.stack")
                            .font(.headline)
                        Spacer()
                        if !bridge.recent.isEmpty {
                            Text("\(bridge.recent.count)")
                                .font(.caption.weight(.bold)).foregroundStyle(.white)
                                .padding(.horizontal, 9).padding(.vertical, 3)
                                .glassSurface(Capsule(), tint: riseGreen, interactive: false)
                        }
                    }
                    if bridge.recent.isEmpty {
                        Text("ما جهّزت شيء بعد — أول مقطع تجهّزه بيظهر هنا وبقسم آخر المقاطع.")
                            .font(.subheadline).foregroundStyle(riseMuted)
                    } else {
                        ForEach(bridge.recent.prefix(3)) { item in
                            HStack(spacing: 12) {
                                RecentThumb(url: bridge.recentURL(item))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.name).font(.subheadline.weight(.semibold))
                                        .lineLimit(1).truncationMode(.middle)
                                    Text("\(fmtBytes(item.size))\(item.res.isEmpty ? "" : " · \(item.res)")")
                                        .font(.caption).foregroundStyle(riseMuted)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(.green)
                            }
                            .padding(10)
                            .glassSurface(RoundedRectangle(cornerRadius: 16, style: .continuous),
                                          interactive: false)
                        }
                    }
                }
                .padding(16)
                .glassSurface(RoundedRectangle(cornerRadius: 22, style: .continuous), interactive: false)
                Label("كل التجهيز يصير على جهازك، والمقطع ما ينرفع لأي سيرفر.",
                      systemImage: "lock.shield.fill")
                    .font(.footnote).foregroundStyle(riseMuted)
            }
            .padding(20).padding(.bottom, 90)
        }
        .refreshable { bridge.refreshAccount() }
        .background(LinearGradient(colors: [Color(red:0.04,green:0.09,blue:0.22), riseHeroBottom], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .foregroundStyle(.primary)
    }

    func overviewStat(_ label: String, _ value: String, _ icon: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: icon).foregroundStyle(riseSandLight)
                .frame(width: 36, height: 36)
                .glassSurface(Circle(), tint: riseGreen.opacity(0.4), interactive: false)
            Text(value).font(.title3.weight(.bold)).lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption).foregroundStyle(riseMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .glassSurface(RoundedRectangle(cornerRadius: 18, style: .continuous), interactive: false)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }
}

// MARK: - Guide

struct GuideView: View {
    @Binding var tab: Int
    let steps: [(String, String, String)] = [
        ("video.fill", "صدّر 60 فريم وفيه صوت", "من الكاميرا أو محررك، بصيغة H.264 أو HEVC. أي صوت ولو خفيف — طريقة الجودة العالية تحتاجه."),
        ("folder.fill", "اختر المقطع من الملفات", "احفظه أول: الصور ← مشاركة ← حفظ في الملفات. الاختيار من مكتبة الصور ممكن ينزّله لـ30 فريم."),
        ("wand.and.stars", "جهّزه", "ضغطة وحدة وخلال ثواني، كل شيء على جهازك."),
        ("tray.and.arrow.down.fill", "احفظه في الملفات", "مو في الصور — الصور تصغّر المقطع."),
        ("arrow.up.circle.fill", "ارفعه من TikTok Studio", "اختر ملف _rise من الملفات، خلّ الخصوصية «الجميع»، وانشره زي ما هو — بدون إضافة صوت أو قص داخل تيك توك، أي تعديل يرجّع الضغط.")
    ]
    let faqs: [(String, String)] = [
        ("ليش لازم يكون فيه صوت؟", "التعديل يكون على نهاية الصوت، وهو اللي يخلي تيك توك يعرض ملفك الأصلي. بدون صوت نستخدم Prism 3.5 بداله."),
        ("وش الفرق بين الوضعين؟", "جودة عالية: مدة طبيعية وهي الموصى بها. نعومة 120: تحفظ كل الفريمات بس المدة الظاهرة تكبر ×4."),
        ("طلع مضغوط، وش أسوي؟", "تأكد: رفعت ملف _rise من الملفات عبر TikTok Studio بالمتصفح (مو التطبيق)، وما أضفت صوت ولا قصيت داخل تيك توك، وانتظر كم دقيقة بعد النشر لأن الجودة العالية تظهر تدريجيًا."),
        ("ليش 120 فريم ما تبقى 120؟", "تيك توك يعرض بحد أقصى 60 فريمًا — وضع نعومة 120 يحفظ فريماتك كلها داخل الملف عشان الحركة تطلع أنعم بعد معالجتهم.")
    ]
    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 14) {
                PageHeader(title: "الدليل", subtitle: "خمس خطوات وخلصت.", icon: "book.fill")
                ForEach(Array(steps.enumerated()), id: \.offset) { pair in
                    HStack(alignment: .top, spacing: 12) {
                        ZStack {
                            Image(systemName: pair.element.0)
                                .font(.headline).foregroundStyle(.white)
                                .frame(width: 46, height: 46)
                                .glassSurface(Circle(), tint: riseGreen.opacity(0.8), interactive: false)
                            Text("\(pair.offset + 1)")
                                .font(.caption2.weight(.bold)).foregroundStyle(.black)
                                .frame(width: 18, height: 18)
                                .background(Color.white, in: Circle())
                                .offset(x: -16, y: -16)
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            Text(pair.element.1).font(.headline)
                            Text(pair.element.2).font(.subheadline).foregroundStyle(riseMuted)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(14)
                    .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("الخطوة \(pair.offset + 1): \(pair.element.1). \(pair.element.2)")
                }
                Label("أسئلة تتكرر", systemImage: "questionmark.circle.fill")
                    .font(.title3.weight(.bold)).padding(.top, 6)
                ForEach(Array(faqs.enumerated()), id: \.offset) { pair in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(pair.element.0).font(.headline)
                        Text(pair.element.1).font(.subheadline).foregroundStyle(riseMuted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
                }
                Button {
                    haptic()
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { tab = 0 }
                } label: {
                    Label("ابدأ التجهيز", systemImage: "wand.and.stars")
                        .font(.headline).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .glassSurface(Capsule(), tint: riseGreen)
                        .contentShape(Capsule())
                }.buttonStyle(.plain)
            }
            .padding(20).padding(.bottom, 90)
        }
        .background(LinearGradient(colors: [Color(red:0.04,green:0.09,blue:0.22), riseHeroBottom], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .foregroundStyle(.primary)
    }
}

// MARK: - Account

struct AccountView: View {
    @ObservedObject var bridge: Bridge
    @State private var confirmDelete = false
    @State private var confirmSignOut = false
    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                PageHeader(title: "حسابي",
                           subtitle: bridge.account.signedIn ? "نقاطك وخطتك وإعداداتك."
                                                              : "سجّل دخولك وابدأ التجهيز.",
                           icon: "person.crop.circle.fill")
                if bridge.account.signedIn {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 12) {
                            Group {
                                if let first = bridge.account.name.first {
                                    Text(String(first)).font(.title3.weight(.bold))
                                } else {
                                    Image(systemName: "person.fill")
                                }
                            }
                            .foregroundStyle(riseGreenDeep)
                            .frame(width: 52, height: 52)
                            .glassSurface(Circle(), tint: riseGreen.opacity(0.55), interactive: false)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(bridge.account.name.isEmpty ? "حسابي" : bridge.account.name)
                                    .font(.title3.weight(.semibold)).lineLimit(1)
                                Text(bridge.account.email)
                                    .font(.subheadline).foregroundStyle(riseMuted).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        Divider()
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 70), spacing: 8)], spacing: 8) {
                            statBox("النقاط", bridge.account.credits < 0 ? "∞" : "\(bridge.account.credits)")
                            statBox("الخطة", bridge.account.plan.capitalized)
                            statBox("مقاطع", "\(bridge.account.videos)")
                            statBox("عالجت", fmtBytes(bridge.account.bytes))
                        }
                    }
                    .padding(16)
                    .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
                    Button { bridge.refreshAccount() } label: {
                        Label("تحديث الحساب", systemImage: "arrow.clockwise")
                            .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44)
                    }.secondaryGlass()
                    Button { confirmSignOut = true } label: {
                        Text("تسجيل الخروج").fontWeight(.semibold)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }.secondaryGlass()
                    Button(role: .destructive) { confirmDelete = true } label: {
                        Text("حذف الحساب").fontWeight(.semibold).foregroundStyle(.red)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }.secondaryGlass()
                } else {
                    SignInCard(bridge: bridge)
                }
                VStack(alignment: .leading, spacing: 4) {
                    legalLink("سياسة الخصوصية", "https://risehd.pages.dev/privacy")
                    Divider()
                    legalLink("الشروط والأحكام", "https://risehd.pages.dev/terms")
                    Divider()
                    legalLink("الدعم والمساعدة", "https://risehd.pages.dev/guide")
                }
                .padding(.horizontal, 16).padding(.vertical, 6)
                .glassSurface(RoundedRectangle(cornerRadius: 20, style: .continuous), interactive: false)
                Text("Rise \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") — التجهيز كله على جهازك، ومقطعك ما ينرفع لأي سيرفر.")
                    .font(.footnote).foregroundStyle(riseMuted)
            }
            .padding(20).padding(.bottom, 90)
        }
        .background(LinearGradient(colors: [Color(red:0.04,green:0.09,blue:0.22), riseHeroBottom], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .foregroundStyle(.primary)
        .onAppear { bridge.refreshAccount() }
        .confirmationDialog("تسجيل الخروج؟", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("تسجيل الخروج", role: .destructive) { bridge.signOut() }
            Button("إلغاء", role: .cancel) {}
        }
        .confirmationDialog("حذف الحساب نهائيًا؟", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("احذف حسابي", role: .destructive) { bridge.deleteAccount() }
            Button("إلغاء", role: .cancel) {}
        } message: {
            Text("بينحذف حسابك ونقاطك وبياناتك ولا يمكن التراجع.")
        }
    }
    func legalLink(_ title: String, _ url: String) -> some View {
        Button {
            if let u = URL(string: url) { UIApplication.shared.open(u) }
        } label: {
            HStack {
                Text(title).fontWeight(.medium)
                Spacer()
                Image(systemName: "arrow.up.left").font(.caption.weight(.semibold))
                    .foregroundStyle(riseMuted)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .glassSurface(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }
    func statBox(_ label: String, _ value: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.headline).lineLimit(1).minimumScaleFactor(0.65)
            Text(label).font(.caption).foregroundStyle(riseMuted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }
}
