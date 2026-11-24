// Browser half of @local/dsh-mobile-access.
//
// Registers one Settings section that shows the tailnet entry link the Host
// published through `tailscale serve`: the URL as text, a copy button, and a QR
// code for a phone. The link carries the process launch token, so it is read
// from the Host's owner-only Fetch route rather than built in the browser —
// the browser half never sees the token any other way.
//
// The Host does the publishing; this module only renders its status and can
// ask for a retry.
window.__ModuleLoader__.load({
	id: "@local/dsh-mobile-access",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const React = require("react");
		const h = React.createElement;

		/** Locale namespace owned by this bundle. */
		const NS = "mobile-access";
		/** Settings section key; the navigation icon registers under the same id. */
		const SECTION_ID = "mobile-access";
		/** Position after the shipped sections (general 0, models 10, plugins 15). */
		const SECTION_ORDER = 20;
		/** Host-side Fetch route, relative to the document base like the RPC transport. */
		const ROUTE = "api/mobile-access";

		const en = {
			nav: "Mobile access",
			title: "Mobile access",
			intro: "Open this workspace from your phone over Tailscale. The link signs the browser in as this device's owner; treat it like a password.",
			loading: "Checking the tailnet publication…",
			starting: "Waiting for the local server to start listening.",
			serving: "Published on your tailnet",
			failed: "Could not publish on the tailnet",
			linkLabel: "Entry link",
			linkHint: "Scan the code on a phone that is signed in to the same tailnet, or open the link there.",
			copy: "Copy link",
			copied: "Copied",
			retry: "Try again",
			retrying: "Republishing…",
			copyFailed: "Could not copy the link",
			loadFailed: "Could not read the publication status",
			securityHint: "Anyone with this link can use this workspace. Tailscale still requires the phone to be on your tailnet.",
			qrLabel: "QR code with the entry link",
			notifyTitle: "Answer notifications",
			notifyIntro: "Get one notification when a chat turn finishes, on this device or on the phone.",
			notifyBody: "The answer is ready",
			notifyUntitled: "Chat",
			notifyOn: "Answer notifications are on",
			notifyOff: "Answer notifications are off",
			notifyEnable: "Turn on",
			notifyDisable: "Turn off",
			notifyAllow: "Allow notifications",
			notifyAsk: "The browser has not decided yet; allowing needs this click.",
			notifyDenied: "The browser blocks notifications for this page. Change that in the site settings, then reload.",
			notifyUnsupported: "This browser cannot show notifications.",
			notifyTest: "Send a test",
			notifyTestBody: "This is what an answer notification looks like.",
			notifyLimit: "The page has to stay open: the notification comes from the page itself, not from a background service. On iPhone and iPad add the page to the Home screen first.",
			notifySystemHint: "In the desktop app the system decides whether a banner appears: allow DeepSeek Harness under macOS System Settings → Notifications, or Windows Settings → System → Notifications.",
		};

		const ru = {
			nav: "Мобильный доступ",
			title: "Мобильный доступ",
			intro: "Откройте это рабочее пространство с телефона через Tailscale. Ссылка входит в браузер как владелец этого устройства — обращайтесь с ней как с паролем.",
			loading: "Проверяю публикацию в tailnet…",
			starting: "Жду, когда локальный сервер начнёт слушать порт.",
			serving: "Опубликовано в вашем tailnet",
			failed: "Не удалось опубликовать в tailnet",
			linkLabel: "Ссылка для входа",
			linkHint: "Отсканируйте код телефоном, подключённым к тому же tailnet, или откройте ссылку на нём.",
			copy: "Копировать ссылку",
			copied: "Скопировано",
			retry: "Повторить",
			retrying: "Публикую заново…",
			copyFailed: "Не удалось скопировать ссылку",
			loadFailed: "Не удалось прочитать состояние публикации",
			securityHint: "Любой, у кого есть эта ссылка, получит доступ к рабочему пространству. Tailscale всё равно требует телефон в вашем tailnet.",
			qrLabel: "QR-код со ссылкой для входа",
			notifyTitle: "Уведомления об ответах",
			notifyIntro: "Одно уведомление, когда чат закончил отвечать: и на этом устройстве, и на телефоне.",
			notifyBody: "Ответ готов",
			notifyUntitled: "Чат",
			notifyOn: "Уведомления об ответах включены",
			notifyOff: "Уведомления об ответах выключены",
			notifyEnable: "Включить",
			notifyDisable: "Выключить",
			notifyAllow: "Разрешить уведомления",
			notifyAsk: "Браузер ещё не спрашивал разрешения; запрос появится после нажатия.",
			notifyDenied: "Браузер блокирует уведомления для этой страницы. Разрешите их в настройках сайта и перезагрузите страницу.",
			notifyUnsupported: "Этот браузер не умеет показывать уведомления.",
			notifyTest: "Проверить",
			notifyTestBody: "Так выглядит уведомление об ответе.",
			notifyLimit: "Страница должна оставаться открытой: уведомление отправляет сама страница, фоновой службы нет. На iPhone и iPad сначала добавьте страницу на экран «Домой».",
			notifySystemHint: "В приложении на компьютере показ баннера решает система: разрешите уведомления для DeepSeek Harness в «Системных настройках» → «Уведомления» на macOS или в «Параметрах» → «Система» → «Уведомления» на Windows.",
		};

		const css = `
.ma_section{max-width:760px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:14px;display:flex}
.ma_heading{margin:0;font-size:18px;font-weight:600}
.ma_intro{color:var(--dsw-alias-label-tertiary);margin:0;font-size:13px;line-height:20px}
.ma_card{border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);flex-direction:column;gap:12px;padding:16px;display:flex}
.ma_status{align-items:center;gap:8px;font-size:13px;display:flex}
.ma_dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary)}
.ma_dot[data-state=serving]{background:var(--dsw-alias-state-success-primary)}
.ma_dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}
.ma_label{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600}
.ma_link{font-family:var(--dsw-font-family);font-size:12px;line-height:18px;word-break:break-all;margin:0;padding:8px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);user-select:all}
.ma_hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}
.ma_error{color:var(--dsw-alias-state-error-primary);margin:0;font-size:12px;line-height:18px;word-break:break-word}
.ma_row{align-items:center;gap:8px;flex-wrap:wrap;display:flex}
.ma_button{font:inherit;font-size:13px;line-height:20px;cursor:pointer;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);padding:5px 12px}
.ma_button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.ma_button:disabled{opacity:.55;cursor:default}
.ma_button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.ma_qr{align-self:flex-start;border-radius:var(--dsw-radius-sm);background:#fff;padding:6px;line-height:0;border:.5px solid var(--dsw-alias-border-l2)}
.ma_qr svg{display:block;width:168px;height:168px}
.ma_meta{color:var(--dsw-alias-label-tertiary);font-size:12px;margin:0}
`;

		/** Inject this module's stylesheet once; the shell does not know about plugin CSS. */
		function ensureStyles() {
			const tagId = "@local/dsh-mobile-access/Section.css";
			if (typeof document === "undefined") return;
			if (document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) !== null) return;
			const tag = document.createElement("style");
			tag.dataset.plugin = "@local/dsh-mobile-access";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}

		/** Absolute URL of the status route inside the document's own mount. */
		function routeUrl() {
			return new URL(ROUTE, document.baseURI).href;
		}

		/**
		 * Read the publication state, optionally asking the Host to republish.
		 * @param retry - POST instead of GET, which forgets a previous failure.
		 */
		async function readStatus(retry) {
			const response = await fetch(routeUrl(), {
				method: retry ? "POST" : "GET",
				headers: { accept: "application/json" },
				cache: "no-store",
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const body = await response.json();
			if (body === null || typeof body !== "object") throw new Error("malformed status");
			return body;
		}

		/** Render the QR path the Host produced; the Host owns encoding. */
		function QRCode({ qr, label }) {
			if (qr === null || typeof qr !== "object" || typeof qr.path !== "string") return null;
			const total = Number(qr.total) || 0;
			if (total <= 0) return null;
			return h("div", { className: "ma_qr" }, h("svg", {
				viewBox: `0 0 ${total} ${total}`,
				role: "img",
				"aria-label": label,
				shapeRendering: "crispEdges",
			}, h("rect", { width: total, height: total, fill: "#ffffff" }), h("path", { d: qr.path, fill: "#000000" })));
		}

		/** localStorage key holding the answer-notification switch. */
		const NOTIFY_KEY = "dsh.mobile-access.notifications";

		/**
		 * What this page may do with notifications right now.
		 * @returns "unsupported", "default", "granted" or "denied".
		 */
		function notificationPermission() {
			if (typeof Notification === "undefined") return "unsupported";
			const permission = Notification.permission;
			return permission === "granted" || permission === "denied" ? permission : "default";
		}

		// The switch defaults to on, so a page that already has permission starts
		// reporting without a detour through Settings.
		function notificationsEnabled() {
			try {
				return window.localStorage.getItem(NOTIFY_KEY) !== "off";
			} catch {
				return true;
			}
		}

		/** The notifier reads the switch when a turn ends, so no cross-component sync is needed. */
		function setNotificationsEnabled(on) {
			try {
				window.localStorage.setItem(NOTIFY_KEY, on ? "on" : "off");
			} catch {
				// A blocked storage area only costs the preference, not the notification.
			}
		}

		/**
		 * Show one system/browser notification.
		 * @param onClick - runs when the user activates the notification.
		 * @returns the Notification, or null when this page may not show one.
		 */
		function showAnswerNotification(title, body, tag, onClick) {
			if (notificationPermission() !== "granted") return null;
			try {
				const notification = new Notification(title, { body, tag });
				notification.onclick = () => {
					try {
						window.focus();
					} catch {
						// Focusing is best effort; the click still opens the chat below.
					}
					onClick();
					notification.close();
				};
				return notification;
			} catch (error) {
				console.warn("[mobile-access] notification failed:", error);
				return null;
			}
		}

		/**
		 * Reveal a session in the main view when the workspace layer is around.
		 * Looked up lazily so this bundle keeps working in a composition without it.
		 */
		function openChatSession(ctx, sessionId) {
			try {
				const workspace = ctx.get("uiWorkspace");
				if (workspace !== undefined && typeof workspace.openSession === "function") {
					workspace.openSession(sessionId);
				}
			} catch (error) {
				console.warn("[mobile-access] could not open the session:", error);
			}
		}

		/**
		 * True inside the Desktop window, which serves the app from `dsh-app://app`.
		 * There the OS, not the document permission, decides whether a banner shows.
		 */
		function isDesktopShell() {
			try {
				return window.location.protocol === "dsh-app:";
			} catch {
				return false;
			}
		}

		/** A finished subagent turn is not the answer the user is waiting for. */
		function isSideTurn(row) {
			return row.origin === "subagent" || row.parentId !== undefined;
		}

		/**
		 * Headless overlay entry: the session list carries the live `running` flag,
		 * so one true→false edge is exactly one finished answer.
		 */
		function AnswerNotifier({ useSessions, openSession, t }) {
			const list = useSessions((snapshot) => snapshot);
			const seen = React.useRef(new Map());

			React.useEffect(() => {
				const byId = list?.byId ?? {};
				const finished = [];
				for (const id of Object.keys(byId)) {
					const row = byId[id];
					if (row.running === true) {
						seen.current.set(id, true);
						continue;
					}
					if (seen.current.get(id) === true) finished.push(row);
					seen.current.set(id, false);
				}
				// Sessions leave the list when they close: forget them so the map
				// cannot grow for the lifetime of the page.
				for (const id of [...seen.current.keys()]) if (byId[id] === undefined) seen.current.delete(id);

				if (finished.length === 0 || !notificationsEnabled()) return;
				for (const row of finished) {
					if (isSideTurn(row)) continue;
					// A chat the user is actually looking at needs no announcement.
					const watching = document.visibilityState === "visible" && document.hasFocus() && (row.retainedBy?.mainView ?? 0) > 0;
					if (watching) continue;
					const title = typeof row.displayTitle === "string" && row.displayTitle !== "" ? row.displayTitle : t("notifyUntitled");
					showAnswerNotification(title, t("notifyBody"), `dsh-answer:${row.id}`, () => openSession(row.id));
				}
			}, [list, openSession, t]);

			return null;
		}

		/** The session list hook only exists where the session plugin is composed. */
		function AnswerNotifierSeat(props) {
			return typeof props.useSessions === "function" ? h(AnswerNotifier, props) : null;
		}

		/** The Settings page itself. */
		function MobileAccessSection({ t }) {
			const [status, setStatus] = React.useState({ phase: "loading" });
			const [copied, setCopied] = React.useState(false);
			const alive = React.useRef(true);

			React.useEffect(() => () => { alive.current = false; }, []);

			const load = React.useCallback(async (retry) => {
				setStatus((previous) => ({ phase: retry ? "retrying" : previous.phase === "ready" ? "ready" : "loading", body: previous.body }));
				try {
					const body = await readStatus(retry);
					if (!alive.current) return;
					setStatus({ phase: "ready", body });
				} catch (error) {
					if (!alive.current) return;
					setStatus({ phase: "failed", message: error instanceof Error ? error.message : String(error) });
				}
			}, []);

			React.useEffect(() => { void load(false); }, [load]);

			const body = status.body;
			const state = status.phase === "ready" ? String(body?.state ?? "") : status.phase === "failed" ? "error" : "starting";

			// The Host may still be binding its port: re-check a bounded number of times,
			// then leave the manual retry button in charge.
			const waits = React.useRef(0);
			React.useEffect(() => {
				if (state !== "starting" || status.phase === "loading") return undefined;
				if (waits.current >= 40) return undefined;
				const timer = setTimeout(() => {
					waits.current += 1;
					void load(false);
				}, 1500);
				return () => { clearTimeout(timer); };
			}, [state, status.phase, load]);

			const copy = async () => {
				const url = typeof body?.url === "string" ? body.url : "";
				if (url === "") return;
				try {
					await navigator.clipboard.writeText(url);
					setCopied(true);
					setTimeout(() => { if (alive.current) setCopied(false); }, 1800);
				} catch {
					setStatus((previous) => ({ ...previous, phase: "failed", message: t("copyFailed") }));
				}
			};

			const heading = status.phase === "loading"
				? t("loading")
				: state === "serving" ? t("serving") : state === "error" ? t("failed") : t("starting");

			const rows = [];
			rows.push(h("div", { className: "ma_status", key: "status" }, [
				h("span", { className: "ma_dot", "data-state": state, key: "dot" }),
				h("span", { key: "text" }, heading),
			]));

			if (state === "serving" && typeof body?.url === "string") {
				rows.push(h("div", { className: "ma_row", key: "actions" }, [
					h("button", { type: "button", className: "ma_button", key: "copy", onClick: () => { void copy(); } }, copied ? t("copied") : t("copy")),
					h("button", { type: "button", className: "ma_button", key: "retry", disabled: status.phase === "retrying", onClick: () => { void load(true); } }, status.phase === "retrying" ? t("retrying") : t("retry")),
				]));
				rows.push(h("div", { key: "link" }, [
					h("p", { className: "ma_label", key: "label" }, t("linkLabel")),
					h("p", { className: "ma_link", key: "url" }, body.url),
					h("p", { className: "ma_hint", key: "hint" }, t("linkHint")),
				]));
				rows.push(h(QRCode, { qr: body.qr, label: t("qrLabel"), key: "qr" }));
				if (typeof body.authority === "string") {
					rows.push(h("p", { className: "ma_meta", key: "authority" }, body.authority));
				}
				rows.push(h("p", { className: "ma_hint", key: "security" }, t("securityHint")));
			} else {
				if (state === "starting" && status.phase !== "loading") {
					rows.push(h("p", { className: "ma_hint", key: "wait" }, t("starting")));
				}
				if (typeof body?.message === "string" && body.message !== "") {
					rows.push(h("p", { className: "ma_error", key: "host-error" }, body.message));
				}
				if (status.phase === "failed" && typeof status.message === "string" && status.message !== "") {
					rows.push(h("p", { className: "ma_error", key: "client-error" }, `${t("loadFailed")}: ${status.message}`));
				}
				rows.push(h("div", { className: "ma_row", key: "retry" }, h("button", {
					type: "button",
					className: "ma_button",
					disabled: status.phase === "retrying",
					onClick: () => { void load(true); },
				}, status.phase === "retrying" ? t("retrying") : t("retry"))));
			}

			return h("section", { className: "ma_section" }, [
				h("h2", { className: "ma_heading", key: "title" }, t("title")),
				h("p", { className: "ma_intro", key: "intro" }, t("intro")),
				h("div", { className: "ma_card", key: "card" }, rows),
				h(NotificationCard, { t, key: "notifications" }),
			]);
		}

		/**
		 * Notification switch shown on the Settings page. The permission state is
		 * read from the browser rather than tracked here, because a user can revoke
		 * it in the site settings while this page stays open.
		 */
		function NotificationCard({ t }) {
			const [permission, setPermission] = React.useState(notificationPermission);
			const [enabled, setEnabled] = React.useState(notificationsEnabled);
			const alive = React.useRef(true);

			React.useEffect(() => () => { alive.current = false; }, []);

			// Coming back from the site settings must show the new state without a reload.
			React.useEffect(() => {
				const sync = () => { if (alive.current) setPermission(notificationPermission()); };
				document.addEventListener("visibilitychange", sync);
				window.addEventListener("focus", sync);
				return () => {
					document.removeEventListener("visibilitychange", sync);
					window.removeEventListener("focus", sync);
				};
			}, []);

			const toggle = () => {
				const next = !enabled;
				setNotificationsEnabled(next);
				setEnabled(next);
			};

			const request = async () => {
				try {
					const result = await Notification.requestPermission();
					if (!alive.current) return;
					setPermission(result === "granted" || result === "denied" ? result : "default");
					if (result === "granted") {
						setNotificationsEnabled(true);
						setEnabled(true);
					}
				} catch (error) {
					console.warn("[mobile-access] permission request failed:", error);
				}
			};

			const test = () => {
				showAnswerNotification(t("notifyUntitled"), t("notifyTestBody"), "dsh-answer-test", () => {});
			};

			const rows = [];
			if (permission === "unsupported" || permission === "denied") {
				rows.push(h("p", { className: "ma_error", key: "note" }, permission === "denied" ? t("notifyDenied") : t("notifyUnsupported")));
			} else {
				rows.push(h("div", { className: "ma_status", key: "state" }, [
					h("span", { className: "ma_dot", "data-state": permission === "granted" && enabled ? "serving" : undefined, key: "dot" }),
					h("span", { key: "text" }, enabled ? t("notifyOn") : t("notifyOff")),
				]));
				if (permission === "default") {
					rows.push(h("p", { className: "ma_hint", key: "ask" }, t("notifyAsk")));
				}
				const buttons = [];
				if (permission === "default") {
					buttons.push(h("button", { type: "button", className: "ma_button", key: "allow", onClick: () => { void request(); } }, t("notifyAllow")));
				}
				buttons.push(h("button", { type: "button", className: "ma_button", key: "toggle", onClick: toggle }, enabled ? t("notifyDisable") : t("notifyEnable")));
				if (permission === "granted") {
					buttons.push(h("button", { type: "button", className: "ma_button", key: "test", onClick: test }, t("notifyTest")));
				}
				rows.push(h("div", { className: "ma_row", key: "buttons" }, buttons));
			}
			if (isDesktopShell()) {
				rows.push(h("p", { className: "ma_hint", key: "system" }, t("notifySystemHint")));
			}
			rows.push(h("p", { className: "ma_hint", key: "limit" }, t("notifyLimit")));

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("notifyTitle")),
				h("p", { className: "ma_intro", key: "intro" }, t("notifyIntro")),
				...rows,
			]);
		}

		/** Phone glyph for the settings navigation row. */
		function MobileAccessIcon({ size }) {
			const edge = Number(size) || 16;
			return h("svg", { width: edge, height: edge, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", focusable: "false" }, [
				h("rect", { key: "body", x: 4.25, y: 1.25, width: 7.5, height: 13.5, rx: 2, stroke: "currentColor", strokeWidth: 1.3 }),
				h("path", { key: "home", d: "M7 12.4h2", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" }),
				h("path", { key: "signal", d: "M13.2 4.4a4.4 4.4 0 0 1 0 5.2M11.1 2.9a7.2 7.2 0 0 1 0 9.4", stroke: "currentColor", strokeWidth: 1.2, strokeLinecap: "round", opacity: 0.75 }),
			]);
		}

		/** Services this browser module registers into. */
		const inject = ["slots", "locale"];

		/**
		 * Register the dictionaries, the Settings section and its navigation icon.
		 * @param ctx - browser plugin context.
		 */
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { en, ru }), "mobile-access: dictionaries");
			const t = ctx.locale.bind(NS);

			ctx.effect(() => {
				ensureStyles();
			}, "mobile-access: stylesheet");

			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: SECTION_ID,
				order: SECTION_ORDER,
				label: () => t("nav"),
				// The shell hands every section a `t` bound to this namespace.
				locale: NS,
			}, MobileAccessSection));

			// The icon registers under the same id as the section it decorates.
			ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
				name: "settings.section.icon",
				id: SECTION_ID,
				order: SECTION_ORDER,
			}, MobileAccessIcon));

			// The frame-wide overlay renders in every column, so one headless entry
			// here hears every finished turn regardless of which chat is open.
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "mobile-access.answer-notifier",
				locale: NS,
				inject: () => ({
					openSession: (sessionId) => openChatSession(ctx, sessionId),
				}),
			}, AnswerNotifierSeat));
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
