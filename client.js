// Browser half of @local/dsh-mobile-access.
//
// Registers one Settings section that shows the links the Host published: the
// local-network one a phone on the same Wi-Fi opens, and the tailnet one
// `tailscale serve` answers. Each is shown as a URL with a copy button and a QR
// code. Both carry the process launch token, so they are read from the Host's
// owner-only Fetch route rather than built in the browser — the browser half
// never sees the token any other way.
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
		/**
		 * Route that saves and checks the Google OAuth client. Separate from the
		 * status route because a POST there is the retry button: saving a client
		 * must not republish anything.
		 */
		const OAUTH_ROUTE = "api/mobile-access/google";

		const en = {
			nav: "Mobile access",
			title: "Mobile access",
			intro: "Open this workspace from your phone: over Wi-Fi on this network, or through Tailscale from anywhere. Either link signs the browser in as this device's owner, so treat it like a password.",
			loading: "Checking the publications…",
			starting: "Waiting for the local web server to start listening.",
			lanTitle: "Local network",
			lanServing: "Published on the local network",
			lanFailed: "Could not publish on the local network",
			lanHint: "Scan the code on a phone connected to the same Wi-Fi, or open the link there.",
			lanSecurity: "This link is plain HTTP: the token and everything you type cross this network unencrypted, and anyone who obtains the link can use this workspace. On Wi-Fi you do not trust, use the tailnet link instead.",
			tailnetTitle: "Tailnet",
			tailnetServing: "Published on your tailnet",
			tailnetFailed: "Could not publish on the tailnet",
			tailnetHint: "Scan the code on a phone that is signed in to the same tailnet, or open the link there.",
			tailnetSecurity: "Anyone with this link can use this workspace. Tailscale still requires the phone to be on your tailnet.",
			publicTitle: "Internet (Tailscale Funnel)",
			publicServing: "Published on the internet",
			publicFailed: "Not published on the internet",
			publicHint: "Open the link on any phone, anywhere: it asks for your Google account and nothing else.",
			publicSignIn: "Sign-in: Google",
			publicNoSignIn: "Sign-in is not configured",
			publicAllowIps: "Admitted client addresses",
			publicAllowNone: "No list — every address reaches the sign-in page, and only the Google account admits it",
			publicSecurity: "Anyone who signs in as the Google address above gets this workspace as its owner. The address list only narrows who may connect; it is not a second password.",
			linkLabel: "Entry link",
			copy: "Copy link",
			copied: "Copied",
			retry: "Try again",
			retrying: "Republishing…",
			copyFailed: "Could not copy the link",
			loadFailed: "Could not read the publication status",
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
			googleTitle: "Google sign-in",
			googleIntro: "The OAuth client that lets the internet link sign you in. Both values are stored on this machine, not in the plugin configuration.",
			googleIdLabel: "Client ID",
			googleSecretLabel: "Client secret",
			googleSecretPlaceholder: "Leave empty to keep the saved secret",
			googleSecretStored: "Saved secret: ",
			googleSecretMissing: "No secret saved yet.",
			googleSecretFromEnv: "The secret comes from the environment or .env.",
			googleSave: "Save",
			googleSaving: "Saving…",
			googleCheck: "Check",
			googleChecking: "Checking…",
			googleSaved: "Saved. The sign-in uses these values immediately.",
			googleSaveFailed: "Could not save the values",
			googleRedirectLabel: "Authorized redirect URI",
			googleRedirectHint: "Add this exact URI to the OAuth client in the Google console (type: Web application). Origins can stay empty.",
			googleCheckOk: "Google accepted this client.",
			googleCheckClientId: "Google does not know this client ID. Check that it belongs to this project and that no character was lost while copying.",
			googleCheckSecret: "Google knows the client ID but rejected the secret, so the secret is wrong or was rotated.",
			googleCheckRedirect: "Google rejected the redirect URI. Add the URI below to this client in the Google console.",
			googleCheckUnreachable: "Could not reach Google",
			googleCheckMissing: "Enter both values first.",
			googleCheckHint: "The check talks to Google's token endpoint with a dummy code, so it proves the ID and secret exist and match. It cannot prove that the redirect URI is registered — only a real sign-in does that.",
			googleFromEnv: "Taken from the environment or .env; saving here overrides it.",
			googleUnwritable: "This composition mounts a read-only credential store, so the values cannot be saved here.",
		};

		const ru = {
			nav: "Мобильный доступ",
			title: "Мобильный доступ",
			intro: "Откройте это рабочее пространство с телефона: по Wi-Fi в этой сети или через Tailscale откуда угодно. Любая из ссылок входит в браузер как владелец этого устройства — обращайтесь с ней как с паролем.",
			loading: "Проверяю публикации…",
			starting: "Жду, когда локальный веб-сервер начнёт слушать порт.",
			lanTitle: "Локальная сеть",
			lanServing: "Опубликовано в локальной сети",
			lanFailed: "Не удалось опубликовать в локальной сети",
			lanHint: "Отсканируйте код телефоном, подключённым к той же сети Wi-Fi, или откройте ссылку на нём.",
			lanSecurity: "Ссылка работает по обычному HTTP: токен и всё введённое идут по этой сети без шифрования, а получивший ссылку получает и доступ к рабочему пространству. В чужой сети Wi-Fi пользуйтесь ссылкой для tailnet.",
			tailnetTitle: "Tailnet",
			tailnetServing: "Опубликовано в вашем tailnet",
			tailnetFailed: "Не удалось опубликовать в tailnet",
			tailnetHint: "Отсканируйте код телефоном, подключённым к тому же tailnet, или откройте ссылку на нём.",
			tailnetSecurity: "Любой, у кого есть эта ссылка, получит доступ к рабочему пространству. Tailscale всё равно требует телефон в вашем tailnet.",
			publicTitle: "Интернет (Tailscale Funnel)",
			publicServing: "Опубликовано в интернете",
			publicFailed: "Не опубликовано в интернете",
			publicHint: "Откройте ссылку на любом телефоне откуда угодно: она спросит только аккаунт Google.",
			publicSignIn: "Вход: Google",
			publicNoSignIn: "Вход не настроен",
			publicAllowIps: "Допущенные адреса клиентов",
			publicAllowNone: "Список не задан — до страницы входа доходит любой адрес, а впускает только аккаунт Google",
			publicSecurity: "Тот, кто войдёт указанным адресом Google, получит это рабочее пространство как владелец. Список адресов лишь сужает, кому можно подключаться; это не второй пароль.",
			linkLabel: "Ссылка для входа",
			copy: "Копировать ссылку",
			copied: "Скопировано",
			retry: "Повторить",
			retrying: "Публикую заново…",
			copyFailed: "Не удалось скопировать ссылку",
			loadFailed: "Не удалось прочитать состояние публикации",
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
			googleTitle: "Вход через Google",
			googleIntro: "OAuth-клиент, с которым интернет-ссылка пускает в рабочее пространство. Оба значения хранятся на этом компьютере, а не в настройках плагина.",
			googleIdLabel: "Client ID",
			googleSecretLabel: "Client secret",
			googleSecretPlaceholder: "Оставьте пустым, чтобы сохранить прежний секрет",
			googleSecretStored: "Сохранённый секрет: ",
			googleSecretMissing: "Секрет ещё не сохранён.",
			googleSecretFromEnv: "Секрет взят из окружения или .env.",
			googleSave: "Сохранить",
			googleSaving: "Сохраняю…",
			googleCheck: "Проверить",
			googleChecking: "Проверяю…",
			googleSaved: "Сохранено. Вход использует эти значения сразу.",
			googleSaveFailed: "Не удалось сохранить значения",
			googleRedirectLabel: "Разрешённый redirect URI",
			googleRedirectHint: "Добавьте этот URI без изменений в OAuth-клиент в консоли Google (тип — Web application). Origins можно оставить пустыми.",
			googleCheckOk: "Google принял этот клиент.",
			googleCheckClientId: "Google не знает такой Client ID. Проверьте, что он из нужного проекта и при копировании не потерялся символ.",
			googleCheckSecret: "Google знает Client ID, но отклонил секрет: он неверный или перевыпущен.",
			googleCheckRedirect: "Google отклонил redirect URI. Добавьте URI ниже в этот клиент в консоли Google.",
			googleCheckUnreachable: "Не удалось связаться с Google",
			googleCheckMissing: "Сначала введите оба значения.",
			googleCheckHint: "Проверка обращается к token endpoint Google с фиктивным кодом, поэтому подтверждает, что Client ID и секрет существуют и подходят друг другу. Зарегистрирован ли redirect URI, она проверить не может — это показывает только настоящий вход.",
			googleFromEnv: "Значение взято из окружения или .env; сохранение здесь его переопределит.",
			googleUnwritable: "В этой конфигурации хранилище секретов только для чтения, сохранить значения здесь нельзя.",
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
.ma_field{flex-direction:column;gap:4px;display:flex}
.ma_input{font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:5px 10px;width:100%;box-sizing:border-box}
.ma_input:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.ma_input:disabled{opacity:.55}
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

		/**
		 * Save or check the Google OAuth client.
		 *
		 * The secret only ever travels from this form to the Host: no response
		 * carries it back, and the stored one is described by a masked preview.
		 *
		 * @param body - `{ action, clientId?, clientSecret? }`.
		 * @returns the Host answer, whose `ok` is false for a refused check.
		 */
		async function postOauth(body) {
			const response = await fetch(new URL(OAUTH_ROUTE, document.baseURI).href, {
				method: "POST",
				headers: { "content-type": "application/json", accept: "application/json" },
				cache: "no-store",
				body: JSON.stringify(body),
			});
			let answer;
			try {
				answer = await response.json();
			} catch {
				throw new Error(`HTTP ${response.status}`);
			}
			if (answer === null || typeof answer !== "object") throw new Error(`HTTP ${response.status}`);
			if (!response.ok && answer.message === undefined && answer.detail === undefined) {
				throw new Error(`HTTP ${response.status}`);
			}
			return answer;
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

		/**
		 * One publication as a card: state dot, link, copy and retry buttons, QR.
		 * Both publications render through this, so a phone sees the same affordances
		 * whichever link it is meant for.
		 *
		 * @param props.t - translator bound to this namespace.
		 * @param props.title - card heading, naming the network.
		 * @param props.publication - the `lan` or root object from the status route.
		 * @param props.serving - status text for a published link.
		 * @param props.failed - status text for a failed publication.
		 * @param props.hint - how to open the link on a phone.
		 * @param props.security - what handing out the link implies.
		 * @param props.busy - whether a retry is in flight.
		 * @param props.onRetry - asks the Host to republish.
		 */
		function PublicationCard({ t, title, publication, serving, failed, hint, security, busy, onRetry }) {
			const [copied, setCopied] = React.useState(false);
			const [copyError, setCopyError] = React.useState(false);
			const alive = React.useRef(true);

			React.useEffect(() => () => { alive.current = false; }, []);

			const state = typeof publication?.state === "string" ? publication.state : "starting";
			const url = typeof publication?.url === "string" ? publication.url : "";

			const copy = async () => {
				if (url === "") return;
				try {
					await navigator.clipboard.writeText(url);
					if (!alive.current) return;
					setCopyError(false);
					setCopied(true);
					setTimeout(() => { if (alive.current) setCopied(false); }, 1800);
				} catch {
					// A plain-HTTP origin is not a secure context, so the clipboard API may be
					// missing entirely. The link above stays selectable, so say so instead of
					// silently doing nothing.
					if (alive.current) setCopyError(true);
				}
			};

			const heading = state === "serving" ? serving : state === "error" ? failed : t("starting");
			const rows = [h("div", { className: "ma_status", key: "status" }, [
				h("span", { className: "ma_dot", "data-state": state, key: "dot" }),
				h("span", { key: "text" }, heading),
			])];

			if (state === "serving" && url !== "") {
				rows.push(h("div", { className: "ma_row", key: "actions" }, [
					h("button", { type: "button", className: "ma_button", key: "copy", onClick: () => { void copy(); } }, copied ? t("copied") : t("copy")),
					h("button", { type: "button", className: "ma_button", key: "retry", disabled: busy, onClick: onRetry }, busy ? t("retrying") : t("retry")),
				]));
				rows.push(h("div", { key: "link" }, [
					h("p", { className: "ma_label", key: "label" }, t("linkLabel")),
					h("p", { className: "ma_link", key: "url" }, url),
					h("p", { className: "ma_hint", key: "hint" }, hint),
				]));
				rows.push(h(QRCode, { qr: publication.qr, label: t("qrLabel"), key: "qr" }));
				if (typeof publication.authority === "string") {
					rows.push(h("p", { className: "ma_meta", key: "authority" }, publication.authority));
				}
				if (copyError) {
					rows.push(h("p", { className: "ma_hint", key: "copy-error" }, t("copyFailed")));
				}
				rows.push(h("p", { className: "ma_hint", key: "security" }, security));
			} else {
				if (typeof publication?.message === "string" && publication.message !== "") {
					rows.push(h("p", { className: "ma_error", key: "host-error" }, publication.message));
				}
				rows.push(h("div", { className: "ma_row", key: "retry" }, h("button", {
					type: "button",
					className: "ma_button",
					disabled: busy,
					onClick: onRetry,
				}, busy ? t("retrying") : t("retry"))));
			}

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, title),
				...rows,
			]);
		}

		/**
		 * Card for the Funnel publication.
		 *
		 * It is drawn apart from {@link PublicationCard} because it has no QR code
		 * and no tokenized link: the address is a sign-in page, and what it shows
		 * besides the link is the state of the two fences around it.
		 *
		 * @param props.t - translator bound to this namespace.
		 * @param props.publication - the `public` block from the status route.
		 * @param props.busy - whether a retry is in flight.
		 * @param props.onRetry - asks the Host to republish.
		 */
		function PublicCard({ t, publication, busy, onRetry }) {
			const [copied, setCopied] = React.useState(false);
			const [copyError, setCopyError] = React.useState(false);
			const alive = React.useRef(true);

			React.useEffect(() => () => { alive.current = false; }, []);

			const state = typeof publication?.state === "string" ? publication.state : "starting";
			const url = typeof publication?.url === "string" ? publication.url : "";
			const allowIps = typeof publication?.allowIps === "string" ? publication.allowIps.trim() : null;

			const copy = async () => {
				if (url === "") return;
				try {
					await navigator.clipboard.writeText(url);
					if (!alive.current) return;
					setCopyError(false);
					setCopied(true);
					setTimeout(() => { if (alive.current) setCopied(false); }, 1800);
				} catch {
					if (alive.current) setCopyError(true);
				}
			};

			const heading = state === "serving" ? t("publicServing") : state === "error" ? t("publicFailed") : t("starting");
			const rows = [h("div", { className: "ma_status", key: "status" }, [
				h("span", { className: "ma_dot", "data-state": state, key: "dot" }),
				h("span", { key: "text" }, heading),
			])];

			if (state === "serving" && url !== "") {
				rows.push(h("div", { className: "ma_row", key: "actions" }, [
					h("button", { type: "button", className: "ma_button", key: "copy", onClick: () => { void copy(); } }, copied ? t("copied") : t("copy")),
					h("button", { type: "button", className: "ma_button", key: "retry", disabled: busy, onClick: onRetry }, busy ? t("retrying") : t("retry")),
				]));
				rows.push(h("div", { key: "link" }, [
					h("p", { className: "ma_label", key: "label" }, t("linkLabel")),
					h("p", { className: "ma_link", key: "url" }, url),
					h("p", { className: "ma_hint", key: "hint" }, t("publicHint")),
				]));
				if (copyError) {
					rows.push(h("p", { className: "ma_hint", key: "copy-error" }, t("copyFailed")));
				}
			} else {
				if (typeof publication?.message === "string" && publication.message !== "") {
					rows.push(h("p", { className: "ma_error", key: "host-error" }, publication.message));
				}
				rows.push(h("div", { className: "ma_row", key: "retry" }, h("button", {
					type: "button",
					className: "ma_button",
					disabled: busy,
					onClick: onRetry,
				}, busy ? t("retrying") : t("retry"))));
			}

			// Both fences around the public link, shown even when it is down: they
			// are what the next attempt will use. Without a sign-in the link is
			// still published, so the reason it cannot let anybody in is spelled out.
			rows.push(h("p", { className: "ma_hint", key: "sign-in" }, t(publication?.signIn ? "publicSignIn" : "publicNoSignIn")));
			if (!publication?.signIn && typeof publication?.signInMessage === "string" && publication.signInMessage !== "") {
				rows.push(h("p", { className: "ma_error", key: "sign-in-error" }, publication.signInMessage));
			}
			if (allowIps !== null) {
				const list = allowIps === "" ? t("publicAllowNone") : `${t("publicAllowIps")}: ${allowIps}`;
				rows.push(h("p", { className: "ma_hint", key: "allow" }, list));
			}
			rows.push(h("p", { className: "ma_hint", key: "security" }, t("publicSecurity")));

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("publicTitle")),
				...rows,
			]);
		}

		/**
		 * The Google OAuth client: two fields, a save button and a check button.
		 *
		 * The saved secret is never rendered: the field starts empty and its
		 * placeholder says that an empty field keeps what is stored, so a form
		 * showing only a masked preview cannot erase the secret by submitting
		 * blank. The client id is not a secret and is filled in from the Host.
		 *
		 * @param props.t - translator bound to this namespace.
		 * @param props.google - the `public.google` block from the status route.
		 * @param props.onSaved - asks the page to re-read the status route.
		 */
		function GoogleCard({ t, google, onSaved }) {
			const savedId = typeof google?.clientId === "string" ? google.clientId : "";
			const [clientId, setClientId] = React.useState(savedId);
			const [clientSecret, setClientSecret] = React.useState("");
			const [phase, setPhase] = React.useState("idle");
			const [notice, setNotice] = React.useState(null);
			const alive = React.useRef(true);
			// The page re-reads the status while a publication is starting, which can
			// land while somebody is typing. Once the field is edited it belongs to
			// the person, and only a save (which clears the flag) puts it back under
			// the Host's control.
			const edited = React.useRef(false);

			React.useEffect(() => () => { alive.current = false; }, []);
			// The Host is the source of truth for a saved id: reloading the status
			// after a save must show what was actually stored.
			React.useEffect(() => {
				if (edited.current) return;
				setClientId(savedId);
			}, [savedId]);

			// A masked preview exists only for a value this machine stores; every
			// environment layer (`env`, `project-env`, `user-env`) reports presence
			// without one. The mask therefore decides the wording, so a value from
			// `.env` is not announced as a saved secret.
			const secretHint = () => {
				if (google?.secretConfigured !== true) return t("googleSecretMissing");
				const masked = typeof google?.secretMasked === "string" && google.secretMasked !== "" ? google.secretMasked : "";
				if (masked === "") return t("googleSecretFromEnv");
				return `${t("googleSecretStored")}${masked}`;
			};

			const writable = google?.clientIdWritable !== false && google?.secretWritable !== false;
			const busy = phase !== "idle";
			const redirectUri = typeof google?.callback === "string" ? google.callback : "";

			const save = async () => {
				setPhase("saving");
				setNotice(null);
				try {
					const answer = await postOauth({ action: "save", clientId, clientSecret });
					if (!alive.current) return;
					if (answer.ok !== true) {
						setNotice({ tone: "error", text: typeof answer.message === "string" ? answer.message : t("googleSaveFailed") });
						setPhase("idle");
						return;
					}
					setClientSecret("");
					edited.current = false;
					setNotice({ tone: "ok", text: t("googleSaved") });
					setPhase("idle");
					onSaved();
				} catch (error) {
					if (!alive.current) return;
					setNotice({ tone: "error", text: `${t("googleSaveFailed")}: ${error instanceof Error ? error.message : String(error)}` });
					setPhase("idle");
				}
			};

			const check = async () => {
				setPhase("checking");
				setNotice(null);
				try {
					const answer = await postOauth({ action: "check", clientId, clientSecret });
					if (!alive.current) return;
					const status = typeof answer.status === "string" ? answer.status : "";
					const detail = typeof answer.detail === "string" ? answer.detail : "";
					const text = status === "ok" ? t("googleCheckOk")
						: status === "client-id" ? t("googleCheckClientId")
						: status === "secret" ? t("googleCheckSecret")
						: status === "redirect" ? t("googleCheckRedirect")
						: status === "missing" ? t("googleCheckMissing")
						: status === "unreachable" ? `${t("googleCheckUnreachable")}${detail === "" ? "" : `: ${detail}`}`
						: typeof answer.message === "string" ? answer.message
						: detail;
					setNotice({ tone: status === "ok" ? "ok" : status === "unreachable" ? "warn" : "error", text });
					setPhase("idle");
				} catch (error) {
					if (!alive.current) return;
					setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
					setPhase("idle");
				}
			};

			const rows = [];
			rows.push(h("div", { className: "ma_field", key: "id" }, [
				h("label", { className: "ma_label", key: "label", htmlFor: "ma-google-id" }, t("googleIdLabel")),
				h("input", {
					id: "ma-google-id",
					className: "ma_input",
					key: "input",
					type: "text",
					value: clientId,
					autoComplete: "off",
					spellCheck: false,
					disabled: !writable || busy,
					onChange: (event) => {
						edited.current = true;
						setClientId(event.target.value);
						setNotice(null);
					},
				}),
			]));
			rows.push(h("div", { className: "ma_field", key: "secret" }, [
				h("label", { className: "ma_label", key: "label", htmlFor: "ma-google-secret" }, t("googleSecretLabel")),
				h("input", {
					id: "ma-google-secret",
					className: "ma_input",
					key: "input",
					type: "password",
					value: clientSecret,
					placeholder: google?.secretConfigured === true ? t("googleSecretPlaceholder") : "",
					autoComplete: "new-password",
					disabled: !writable || busy,
					onChange: (event) => { setClientSecret(event.target.value); setNotice(null); },
				}),
				h("p", { className: "ma_hint", key: "stored" }, secretHint()),
			]));

			const buttons = [
				h("button", { type: "button", className: "ma_button", key: "save", disabled: !writable || busy, onClick: () => { void save(); } }, phase === "saving" ? t("googleSaving") : t("googleSave")),
				h("button", { type: "button", className: "ma_button", key: "check", disabled: busy, onClick: () => { void check(); } }, phase === "checking" ? t("googleChecking") : t("googleCheck")),
			];
			rows.push(h("div", { className: "ma_row", key: "buttons" }, buttons));

			if (notice !== null) {
				rows.push(h("p", {
					className: notice.tone === "ok" ? "ma_hint" : notice.tone === "warn" ? "ma_hint" : "ma_error",
					key: "notice",
					role: "status",
				}, notice.text));
			}
			// Any layer other than this machine's own file answers the same way: the
			// value works now, and saving here takes precedence over it.
			const fromEnvironment = (source) => typeof source === "string" && source !== "file";
			if (writable && (fromEnvironment(google?.clientIdSource) || fromEnvironment(google?.secretSource))) {
				rows.push(h("p", { className: "ma_hint", key: "env" }, t("googleFromEnv")));
			}
			if (!writable) {
				rows.push(h("p", { className: "ma_error", key: "readonly" }, t("googleUnwritable")));
			}
			if (redirectUri !== "") {
				rows.push(h("div", { key: "redirect" }, [
					h("p", { className: "ma_label", key: "label" }, t("googleRedirectLabel")),
					h("p", { className: "ma_link", key: "uri" }, redirectUri),
					h("p", { className: "ma_hint", key: "hint" }, t("googleRedirectHint")),
				]));
			}
			rows.push(h("p", { className: "ma_hint", key: "check-hint" }, t("googleCheckHint")));

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("googleTitle")),
				h("p", { className: "ma_intro", key: "intro" }, t("googleIntro")),
				...rows,
			]);
		}

		/** The Settings page itself. */
		function MobileAccessSection({ t }) {
			const [status, setStatus] = React.useState({ phase: "loading" });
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
			const lan = body?.lan;
			const state = status.phase === "ready" ? String(body?.state ?? "") : status.phase === "failed" ? "error" : "starting";
			const lanState = status.phase === "ready" && typeof lan?.state === "string" ? lan.state : state;

			// The Host may still be binding its port: re-check a bounded number of times,
			// then leave the manual retry button in charge.
			const waits = React.useRef(0);
			const waiting = state === "starting" || lanState === "starting";
			React.useEffect(() => {
				if (!waiting || status.phase === "loading") return undefined;
				if (waits.current >= 40) return undefined;
				const timer = setTimeout(() => {
					waits.current += 1;
					void load(false);
				}, 1500);
				return () => { clearTimeout(timer); };
			}, [waiting, status.phase, load]);

			const retry = () => { void load(true); };
			const busy = status.phase === "retrying";

			const cards = [];
			if (status.phase === "loading" || (status.phase === "retrying" && body === undefined)) {
				cards.push(h("p", { className: "ma_hint", key: "loading" }, t("loading")));
			} else if (status.phase === "failed") {
				// The status route never answered, so nothing is known about either
				// publication: a card here would invent a state for it.
				cards.push(h("p", { className: "ma_error", key: "client-error" }, t("loadFailed")));
				if (typeof status.message === "string" && status.message !== "") {
					cards.push(h("p", { className: "ma_hint", key: "client-reason" }, status.message));
				}
				cards.push(h("div", { className: "ma_row", key: "retry" }, h("button", {
					type: "button",
					className: "ma_button",
					onClick: retry,
				}, t("retry"))));
			} else {
				// A Host that predates the local-network publication reports no `lan`
				// block at all; drawing a card for it would claim to be waiting forever.
				if (lan !== undefined && lan !== null) {
					cards.push(h(PublicationCard, {
						key: "lan",
						t,
						title: t("lanTitle"),
						publication: lan,
						serving: t("lanServing"),
						failed: t("lanFailed"),
						hint: t("lanHint"),
						security: t("lanSecurity"),
						busy,
						onRetry: retry,
					}));
				}
				cards.push(h(PublicationCard, {
					key: "tailnet",
					t,
					title: t("tailnetTitle"),
					publication: body,
					serving: t("tailnetServing"),
					failed: t("tailnetFailed"),
					hint: t("tailnetHint"),
					security: t("tailnetSecurity"),
					busy,
					onRetry: retry,
				}));
				// A Host without Funnel support reports no `public` block; drawing the
				// card would promise a publication it never attempts.
				if (body.public !== undefined && body.public !== null) {
					cards.push(h(PublicCard, {
						key: "public",
						t,
						publication: body.public,
						busy,
						onRetry: retry,
					}));
					// A Host that predates the form reports no `google` block; the card
					// would offer fields nothing reads.
					if (body.public.google !== undefined && body.public.google !== null) {
						cards.push(h(GoogleCard, {
							key: "google",
							t,
							google: body.public.google,
							onSaved: () => { void load(false); },
						}));
					}
				}
			}

			return h("section", { className: "ma_section" }, [
				h("h2", { className: "ma_heading", key: "title" }, t("title")),
				h("p", { className: "ma_intro", key: "intro" }, t("intro")),
				...cards,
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
