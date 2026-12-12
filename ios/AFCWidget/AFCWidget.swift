// AFC Widget (WidgetKit) für die App-Hülle 14.0.
// Liest dasselbe /api/widget wie das Scriptable-Skript (lib/widget.js) und zeigt den besten Startplatz
// auf dem Homescreen (klein, mittel) und dem Sperrbildschirm (rund, rechteckig, Zeile).
// Den persönlichen Link legt die App nach der Anmeldung in die gemeinsame App Group (WidgetBridge.swift).

import WidgetKit
import SwiftUI

let afcAppGroup = "group.ch.afc.app"
let afcURLKey = "widgetURL"

// MARK: - Daten (gleiche Felder wie lib/widget.js)

struct WBest: Codable {
    let id: String
    let name: String
    let short: String
    let score: Int
    let label: String
    let cls: String
    let from: Int
    let to: Int
}

struct WMore: Codable {
    let id: String
    let short: String
    let score: Int
    let cls: String
}

struct WWarn: Codable {
    let text: String
    let level: String
}

struct WData: Codable {
    let ok: Bool
    let error: String?
    let dayLabel: String?
    let fav: Bool?
    let stale: Bool?
    let at: String?
    let best: WBest?
    let more: [WMore]?
    let warn: WWarn?
    let url: String?
}

struct AFCEntry: TimelineEntry {
    let date: Date
    let data: WData?
    let offline: Bool
    let base: URL?

    static let sample = AFCEntry(
        date: Date(),
        data: WData(ok: true, error: nil, dayLabel: "Heute", fav: true, stale: false, at: nil,
                    best: WBest(id: "amisbuehl", name: "Amisbühl", short: "Amisbühl", score: 84, label: "Startbereit", cls: "ok", from: 11, to: 15),
                    more: [WMore(id: "first", short: "First", score: 78, cls: "warn"), WMore(id: "niesen", short: "Niesen", score: 66, cls: "warn")],
                    warn: nil, url: "/?site=amisbuehl"),
        offline: false, base: nil)
}

// MARK: - Laden mit Zwischenspeicher (offline zeigt das Widget den letzten Stand)

struct Loader {
    static var defaults: UserDefaults? { UserDefaults(suiteName: afcAppGroup) }

    static func load() async -> AFCEntry {
        guard let s = defaults?.string(forKey: afcURLKey), let url = URL(string: s) else {
            return AFCEntry(date: Date(), data: WData(ok: false, error: "In AFC anmelden", dayLabel: nil, fav: nil, stale: nil, at: nil, best: nil, more: nil, warn: nil, url: nil), offline: false, base: nil)
        }
        let base = URL(string: "/", relativeTo: url)?.absoluteURL
        do {
            var req = URLRequest(url: url)
            req.timeoutInterval = 12
            let (raw, _) = try await URLSession.shared.data(for: req)
            let d = try JSONDecoder().decode(WData.self, from: raw)
            if d.ok { defaults?.set(raw, forKey: "widgetCache") }
            return AFCEntry(date: Date(), data: d, offline: false, base: base)
        } catch {
            if let raw = defaults?.data(forKey: "widgetCache"), let d = try? JSONDecoder().decode(WData.self, from: raw) {
                return AFCEntry(date: Date(), data: d, offline: true, base: base)
            }
            return AFCEntry(date: Date(), data: WData(ok: false, error: "Keine Verbindung", dayLabel: nil, fav: nil, stale: nil, at: nil, best: nil, more: nil, warn: nil, url: nil), offline: true, base: base)
        }
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> AFCEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (AFCEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(await Loader.load()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AFCEntry>) -> Void) {
        Task {
            let e = await Loader.load()
            // alle 30 Minuten neu; iOS entscheidet selbst, wann genau (Budget)
            completion(Timeline(entries: [e], policy: .after(Date().addingTimeInterval(30 * 60))))
        }
    }
}

// MARK: - Darstellung

extension Color {
    static func afc(_ cls: String) -> Color {
        switch cls {
        case "ok": return Color(red: 0.20, green: 0.78, blue: 0.48)
        case "warn": return Color(red: 0.95, green: 0.70, blue: 0.24)
        default: return Color(red: 0.94, green: 0.35, blue: 0.35)
        }
    }
    static let afcBg = Color(red: 0.06, green: 0.11, blue: 0.17)
    static let afcBg2 = Color(red: 0.10, green: 0.18, blue: 0.27)
}

struct AFCWidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: AFCEntry

    var deepLink: URL? {
        guard let b = entry.base else { return nil }
        return URL(string: entry.data?.url ?? "/", relativeTo: b)?.absoluteURL
    }

    var body: some View {
        content
            .widgetURL(deepLink)
            .containerBackground(for: .widget) {
                if family == .systemSmall || family == .systemMedium {
                    LinearGradient(colors: [.afcBg2, .afcBg], startPoint: .top, endPoint: .bottom)
                } else {
                    AccessoryWidgetBackground()
                }
            }
    }

    @ViewBuilder var content: some View {
        let d = entry.data
        switch family {
        case .accessoryInline:
            if let b = d?.best { Text("\(d?.dayLabel ?? "") \(b.score) \(b.short)\(d?.warn != nil ? " ⚠︎" : "")") } else { Text("AFC: \(d?.error ?? "kein Fenster")") }
        case .accessoryCircular:
            VStack(spacing: 0) {
                Text(d?.best.map { "\($0.score)" } ?? "–").font(.system(size: 20, weight: .heavy, design: .rounded))
                Text(d?.warn != nil ? "⚠︎" : "AFC").font(.system(size: 10, weight: .bold, design: .rounded))
            }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text("AFC \(d?.dayLabel ?? "")").font(.system(size: 11, weight: .bold, design: .rounded))
                if let b = d?.best {
                    Text("\(b.score) \(b.short)").font(.system(size: 17, weight: .heavy, design: .rounded)).lineLimit(1).minimumScaleFactor(0.6)
                    Text(d?.warn.map { "⚠︎ \($0.text)" } ?? "\(b.from)–\(b.to) Uhr · \(b.label)").font(.system(size: 11, design: .rounded)).lineLimit(1)
                } else {
                    Text(d?.error ?? "Kein Flugfenster").font(.system(size: 13, weight: .bold, design: .rounded))
                }
            }
        default:
            home(d)
        }
    }

    @ViewBuilder func home(_ d: WData?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("AFC · \(d?.dayLabel ?? "")").font(.system(size: 12, weight: .bold, design: .rounded)).foregroundStyle(.white.opacity(0.62))
                Spacer()
                if d?.fav == true { Text("★").font(.system(size: 11)).foregroundStyle(.white.opacity(0.62)) }
            }
            if let b = d?.best {
                HStack(alignment: .center, spacing: 14) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("\(b.score)").font(.system(size: family == .systemSmall ? 40 : 44, weight: .heavy, design: .rounded)).foregroundStyle(Color.afc(b.cls))
                            .contentTransition(.numericText())
                        Text(b.label).font(.system(size: 12, weight: .bold, design: .rounded)).foregroundStyle(Color.afc(b.cls))
                    }
                    if family != .systemSmall {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(b.name).font(.system(size: 17, weight: .bold, design: .rounded)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                            Text("\(b.from)–\(b.to) Uhr").font(.system(size: 13, design: .rounded)).foregroundStyle(.white.opacity(0.62))
                            ForEach(d?.more ?? [], id: \.id) { m in
                                HStack(spacing: 4) {
                                    Text(m.short).foregroundStyle(.white.opacity(0.62))
                                    Text("\(m.score)").bold().foregroundStyle(Color.afc(m.cls))
                                }.font(.system(size: 12, design: .rounded))
                            }
                        }
                        Spacer(minLength: 0)
                    }
                }
                if family == .systemSmall {
                    Text(b.short).font(.system(size: 14, weight: .bold, design: .rounded)).foregroundStyle(.white).lineLimit(1)
                    Text("\(b.from)–\(b.to) Uhr").font(.system(size: 11, design: .rounded)).foregroundStyle(.white.opacity(0.62))
                }
            } else {
                Text(d?.ok == false ? (d?.error ?? "Keine Daten") : "Kein Flugfenster").font(.system(size: 15, weight: .bold, design: .rounded)).foregroundStyle(.white)
            }
            Spacer(minLength: 0)
            if let w = d?.warn {
                Text("⚠︎ \(w.text)").font(.system(size: 11, weight: .bold, design: .rounded)).foregroundStyle(Color.afc(w.level))
            } else if entry.offline || d?.stale == true {
                Text(entry.offline ? "offline · letzter Stand" : "Prognose älter als 3 h").font(.system(size: 10, design: .rounded)).foregroundStyle(.white.opacity(0.62))
            }
        }
    }
}

// MARK: - Widget

@main
struct AFCWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AFCBest", provider: Provider()) { entry in
            AFCWidgetView(entry: entry)
        }
        .configurationDisplayName("AFC · Bester Startplatz")
        .description("Score und Zeitfenster des besten Startplatzes, abends für morgen.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

#Preview(as: .systemMedium) { AFCWidget() } timeline: { AFCEntry.sample }
