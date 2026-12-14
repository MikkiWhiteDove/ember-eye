// Ember Eye — оболочка для macOS.
// Окно на каждом экране лежит на уровне рабочего стола: выше обоев, ниже иконок и папок.
// Окно не принимает мышь; клики по пустому столу ловятся глобальным монитором и передаются в веб-рендерер.
import Cocoa
import WebKit
import IOKit.ps
import ServiceManagement

final class WallWindow: NSWindow {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

final class Eye: NSObject, WKNavigationDelegate {
    let screen: NSScreen
    let window: WallWindow
    let web: WKWebView
    var ready = false
    var onReady: ((Eye) -> Void)?

    init(screen: NSScreen, handler: WKScriptMessageHandler) {
        self.screen = screen
        window = WallWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) + 1)
        window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenNone]
        window.ignoresMouseEvents = true
        window.isOpaque = true
        window.backgroundColor = .black
        window.hasShadow = false
        window.isReleasedWhenClosed = false

        let cfg = WKWebViewConfiguration()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.add(handler, name: "ee")
        web = WKWebView(frame: NSRect(origin: .zero, size: screen.frame.size), configuration: cfg)
        web.autoresizingMask = [.width, .height]
        super.init()
        web.navigationDelegate = self
        window.contentView = web
        window.setFrame(screen.frame, display: true)

        let dir = Bundle.main.resourceURL!.appendingPathComponent("web")
        web.loadFileURL(dir.appendingPathComponent("index.html"), allowingReadAccessTo: dir)
        window.orderFront(nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        onReady?(self)
    }

    func js(_ code: String) {
        guard ready else { return }
        web.evaluateJavaScript(code, completionHandler: nil)
    }

    /// Точка экрана (координаты AppKit) → CSS-координаты окна, (0,0) слева сверху.
    func local(_ p: NSPoint) -> NSPoint {
        let f = screen.frame
        return NSPoint(x: p.x - f.minX, y: f.maxY - p.y)
    }

    func close() {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "ee")
        window.orderOut(nil)
        window.close()
    }
}

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler {
    let stageNames = ["Тлеющий", "Клинки", "Звезда", "Затмение"]
    let defaults = UserDefaults.standard
    var eyes: [Eye] = []
    var statusItem: NSStatusItem!
    var stageItems: [NSMenuItem] = []
    var soundItem: NSMenuItem!, pauseItem: NSMenuItem!, loginItem: NSMenuItem!
    var lastPointer = NSPoint(x: -1, y: -1)
    var fps = 30

    var stage: Int { get { defaults.integer(forKey: "stage") } set { defaults.set(newValue, forKey: "stage") } }
    var embers: Int {
        get { defaults.object(forKey: "embers") == nil ? 0 : defaults.integer(forKey: "embers") }
        set { defaults.set(newValue, forKey: "embers") }
    }
    var soundOn: Bool {
        get { defaults.object(forKey: "sound") == nil ? true : defaults.bool(forKey: "sound") }
        set { defaults.set(newValue, forKey: "sound") }
    }
    var userPaused = false
    var debugRun = false          // режим --snapshot: не ставить на паузу, даже если стол закрыт

    func applicationDidFinishLaunching(_ n: Notification) {
        NSApp.setActivationPolicy(.accessory)
        buildMenu()
        rebuildWindows()

        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                               object: nil, queue: .main) { [weak self] _ in self?.rebuildWindows() }
        NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification,
                                               object: nil, queue: .main) { [weak self] _ in self?.updatePause() }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.screensDidSleepNotification,
                                                          object: nil, queue: .main) { [weak self] _ in self?.updatePause(forceOff: true) }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.screensDidWakeNotification,
                                                          object: nil, queue: .main) { [weak self] _ in self?.updatePause() }

        if let i = CommandLine.arguments.firstIndex(of: "--snapshot"), i + 1 < CommandLine.arguments.count {
            runSnapshotScript(dir: CommandLine.arguments[i + 1])
        }

        let mon = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown]) { [weak self] e in self?.handleClick(e) }
        log("старт: монитор кликов \(mon == nil ? "НЕ создан" : "создан"), экранов \(NSScreen.screens.count)")

        // Курсор: 30 раз в секунду, только если сдвинулся и мы не на паузе.
        Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { [weak self] _ in self?.sendPointer() }
        // Питание: от батареи — 20 кадров, от сети — 30.
        Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in self?.updatePower() }
        updatePower()
    }

    // MARK: окна

    func rebuildWindows() {
        eyes.forEach { $0.close() }
        eyes = NSScreen.screens.enumerated().map { i, screen in
            let eye = Eye(screen: screen, handler: self)
            let primary = i == 0
            eye.onReady = { [weak self] e in
                guard let self else { return }
                e.js("EE.init({stage:\(self.stage), embers:\(self.embers), sound:\(self.soundOn && primary), primary:\(primary), fps:\(self.fps)})")
                self.updatePause()
            }
            return eye
        }
    }

    func updatePause(forceOff: Bool = false) {
        for e in eyes {
            let visible = e.window.occlusionState.contains(.visible)
            let paused = !debugRun && (userPaused || forceOff || !visible)
            e.js("EE.setPaused(\(paused))")
        }
    }

    func updatePower() {
        let src = IOPSGetProvidingPowerSourceType(nil)?.takeRetainedValue() as String?
        let newFps = (src == kIOPMBatteryPowerKey) ? 20 : 30
        if newFps != fps { fps = newFps; eyes.forEach { $0.js("EE.setFps(\(newFps))") } }
    }

    // MARK: мышь

    /// Клик считается кликом по столу, если под курсором нет обычного окна, Dock или строки меню.
    /// Журнал кликов: ~/Library/Logs/EmberEye.log — только при `defaults write com.mikhailbelov.embereye debugLog -bool true`
    func log(_ line: String) {
        guard debugRun || defaults.bool(forKey: "debugLog") else { return }
        let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/EmberEye.log")
        let text = "\(Date()) \(line)\n"
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(text.data(using: .utf8)!); try? h.close() }
        else { try? text.write(to: url, atomically: true, encoding: .utf8) }
    }
    var lastHit = ""

    func isDesktopClick(_ p: NSPoint) -> Bool {
        guard let mainH = NSScreen.screens.first?.frame.height,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]
        else { return false }
        let cg = CGPoint(x: p.x, y: mainH - p.y)
        let me = ProcessInfo.processInfo.processIdentifier
        for w in list {                                  // список идёт спереди назад
            if (w[kCGWindowOwnerPID as String] as? Int32) == me { continue }
            guard let b = w[kCGWindowBounds as String] as? [String: CGFloat],
                  let layer = w[kCGWindowLayer as String] as? Int else { continue }
            let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
            guard r.contains(cg) else { continue }
            if (w[kCGWindowAlpha as String] as? Double ?? 1) < 0.05 { continue }
            // «Показать рабочий стол» (Dock) и «Нажатие на обои» (WindowManager) кладут поверх всего экрана
            // невидимое окно, чтобы поймать клик для возврата окон. Это всё ещё клик по столу.
            let owner = w[kCGWindowOwnerName as String] as? String ?? ""
            if owner == "Dock" || owner == "WindowManager", NSScreen.screens.contains(where: { abs($0.frame.width - r.width) < 2 && abs($0.frame.height - r.height) < 2 }) { continue }
            lastHit = "\(w[kCGWindowOwnerName as String] ?? "?") layer=\(layer) bounds=\(r) name=\(w[kCGWindowName as String] ?? "")"
            return layer < 0                             // слой иконок рабочего стола — отрицательный
        }
        return true
    }

    func handleClick(_ e: NSEvent) {
        guard !userPaused else { log("click: на паузе"); return }
        let p = NSEvent.mouseLocation
        lastHit = "ничего"
        let desk = isDesktopClick(p)
        log("click p=\(p) count=\(e.clickCount) desktop=\(desk) top=\(lastHit)")
        guard desk, let eye = eyes.first(where: { NSMouseInRect(p, $0.screen.frame, false) }) else { return }
        let l = eye.local(p)
        eye.web.evaluateJavaScript("EE.click(\(l.x),\(l.y),\(e.clickCount))") { [weak self] r, err in
            self?.log("  → js=\(r ?? "nil") err=\(err?.localizedDescription ?? "-") ready=\(eye.ready)")
        }
    }

    func sendPointer() {
        guard !userPaused else { return }
        let p = NSEvent.mouseLocation
        guard p != lastPointer else { return }
        lastPointer = p
        for eye in eyes { let l = eye.local(p); eye.js("EE.pointer(\(l.x),\(l.y))") }
    }

    // MARK: сообщения от рендерера

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let body = m.body as? [String: Any], let s = body["stage"] as? Int else { return }
        stage = s
        embers = (body["embers"] as? Int) ?? (s == 0 ? 0 : 3)
        refreshMenu()
        // остальные экраны — молча за основным
        for eye in eyes where eye.web !== m.webView { eye.js("EE.setStage(\(s), true)") }
    }

    // MARK: отладка — снимки окна без разрешения на запись экрана

    /// Прогоняет клики по глазу и сохраняет кадры в dir. Запуск: EmberEye --snapshot /path
    func runSnapshotScript(dir: String) {
        debugRun = true
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let steps: [(Double, String?, String?)] = [
            (2.0, "EE.restart()", nil), (3.5, nil, "0-start"),
            (4.0, "EE.click(W/2,H/2,1)", nil), (5.4, "EE.click(W/2,H/2,1)", nil), (6.8, "EE.click(W/2,H/2,1)", nil),
            (8.6, nil, "1-embers"),
            (9.0, "EE.click(W/2,H/2,1)", nil), (9.6, nil, "2-slam"), (11.0, nil, "3-blades"),
            (11.5, "EE.click(W/2,H/2,1)", nil), (13.5, nil, "4-star"),
            (14.0, "EE.click(W/2,H/2,2)", nil), (15.0, nil, "5-burst"),
            (17.0, "EE.click(W/2,H/2,1)", nil), (20.0, nil, "6-eclipse"),
            (20.5, "EE.audioState()", "audio"),
        ]
        for (at, code, shot) in steps {
            DispatchQueue.main.asyncAfter(deadline: .now() + at) { [weak self] in
                guard let eye = self?.eyes.first else { return }
                if let code {
                    let js = "(()=>{const W=innerWidth,H=innerHeight;return \(code)})()"
                    eye.web.evaluateJavaScript(js) { r, err in
                        if shot == "audio" {
                            let line = "audio=\(r ?? "nil") err=\(err?.localizedDescription ?? "-")\n"
                            try? line.write(toFile: dir + "/log.txt", atomically: true, encoding: .utf8)
                        }
                    }
                } else if let shot {
                    // WebGL-холст отдаёт кадр сам: системный снимок окна видит его пустым
                    eye.web.evaluateJavaScript("[EE.paused(), EE.capture()]") { r, _ in
                        guard let arr = r as? [Any], let url = arr.last as? String,
                              let comma = url.firstIndex(of: ","),
                              let data = Data(base64Encoded: String(url[url.index(after: comma)...])) else { return }
                        try? data.write(to: URL(fileURLWithPath: dir + "/\(shot).jpg"))
                        let note = "\(shot) paused=\(arr.first ?? "?")\n"
                        if let h = FileHandle(forWritingAtPath: dir + "/shots.txt") { h.seekToEndOfFile(); h.write(note.data(using: .utf8)!); h.closeFile() }
                        else { try? note.write(toFile: dir + "/shots.txt", atomically: true, encoding: .utf8) }
                    }
                }
            }
        }
    }

    // MARK: меню

    func buildMenu() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(systemSymbolName: "eye.fill", accessibilityDescription: "Ember Eye")
        let menu = NSMenu()
        let head = NSMenuItem(title: "Узор", action: nil, keyEquivalent: ""); head.isEnabled = false
        menu.addItem(head)
        for (i, name) in stageNames.enumerated() {
            let it = NSMenuItem(title: name, action: #selector(pickStage(_:)), keyEquivalent: "\(i + 1)")
            it.tag = i; it.target = self
            menu.addItem(it); stageItems.append(it)
        }
        let restart = NSMenuItem(title: "Пробудить заново", action: #selector(restart), keyEquivalent: "0")
        restart.target = self; menu.addItem(restart)
        menu.addItem(.separator())
        soundItem = NSMenuItem(title: "Звук", action: #selector(toggleSound), keyEquivalent: "s"); soundItem.target = self
        pauseItem = NSMenuItem(title: "Пауза", action: #selector(togglePause), keyEquivalent: "p"); pauseItem.target = self
        loginItem = NSMenuItem(title: "Запускать при входе", action: #selector(toggleLogin), keyEquivalent: ""); loginItem.target = self
        [soundItem, pauseItem, loginItem].forEach { menu.addItem($0!) }
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Выйти", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        statusItem.menu = menu
        refreshMenu()
    }

    func refreshMenu() {
        for it in stageItems { it.state = it.tag == stage ? .on : .off }
        soundItem.state = soundOn ? .on : .off
        pauseItem.state = userPaused ? .on : .off
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }

    @objc func pickStage(_ sender: NSMenuItem) {
        stage = sender.tag; embers = 3
        for (i, eye) in eyes.enumerated() { eye.js("EE.setStage(\(sender.tag), \(i != 0))") }
        refreshMenu()
    }
    @objc func restart() {
        stage = 0; embers = 0
        eyes.forEach { $0.js("EE.restart()") }
        refreshMenu()
    }
    @objc func toggleSound() {
        soundOn.toggle()
        eyes.first?.js("EE.setSound(\(soundOn))")
        refreshMenu()
    }
    @objc func togglePause() {
        userPaused.toggle(); updatePause(); refreshMenu()
    }
    @objc func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() }
            else { try SMAppService.mainApp.register() }
        } catch {
            let a = NSAlert(); a.messageText = "Не получилось изменить автозапуск"
            a.informativeText = "\(error.localizedDescription)\nПереложите Ember Eye в «Программы» и попробуйте снова."
            a.runModal()
        }
        refreshMenu()
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.run()
