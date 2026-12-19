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
		/**
		 * Route that saves, checks and forgets the Telegram bot token. Its own route
		 * for the same reason as the OAuth one, plus one more: saving a token starts
		 * or stops a bot, which a status read must never do.
		 */
		const TELEGRAM_ROUTE = "api/mobile-access/telegram";
		/**
		 * Route that stores the gesture switches. Its own route for the same reason
		 * the bot token has one: a POST on the status route republishes the links,
		 * and a swipe preference must not do that.
		 */
		const GESTURES_ROUTE = "api/mobile-access/gestures";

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
			notifyTestSent: "The browser accepted the test notification. If no banner appeared, the system may still be holding it: check the notification settings of this device.",
			notifyTestRefused: "Nothing was shown: the browser refused the notification for this page. Check the site settings and reload.",
			notifyTestUnavailable: "Nothing was shown: this browser has no notification support here.",
			notifyTestNoWorker: "Nothing was shown: the page could not register the notification service worker. It needs the HTTPS link — the tailnet or Funnel address — and it cannot be registered over the plain Wi-Fi address.",
			notifyLimit: "Notifications about a closed page need background delivery switched on below; the browser has to allow notifications first. On iPhone and iPad add the page to the Home screen, otherwise the system shows nothing.",
			notifyPushTitle: "Background delivery",
			notifyPushHint: "The Host sends the notification through the browser's push service, so it arrives with this page closed, minimised or asleep. It needs the HTTPS address — tailnet or Funnel — and the browser's permission.",
			notifyPushOn: "This browser is subscribed",
			notifyPushOff: "This browser is not subscribed",
			notifyPushEnable: "Subscribe this browser",
			notifyPushDisable: "Unsubscribe",
			notifyPushTest: "Send a background test",
			notifyPushTestSent: "The Host sent one notification through the push service. If nothing appeared, check that the system does not hold notifications for this browser.",
			notifyPushNeedsHttps: "Background delivery needs the HTTPS address of this workspace — the tailnet or Funnel link. The plain Wi-Fi address cannot register the worker it needs.",
			notifyPushNoKey: "The Host has not produced a key for push yet; reopen this page and try again.",
			notifyPushFailed: "The subscription was not saved. Check the Host log and try again.",
			notifySystemHint: "In the desktop app the system decides whether a banner appears: allow DeepSeek Harness under macOS System Settings → Notifications, or Windows Settings → System → Notifications.",
			notifyMutedTitle: "Muted chats and workspaces",
			notifyMutedIntro: "A muted chat or workspace stays silent here and on the phone: no banner, no background push and no Telegram mirror. The only exception is the answer to a prompt written in Telegram itself. Confirmations and questions stay silent here and in push; the chat still shows as unread in the list.",
			notifyMutedWorkspacesLabel: "Workspaces",
			notifyMutedChatsLabel: "Muted chats",
			notifyMutedWorkspacesEmpty: "No workspace is registered on this Host yet.",
			notifyMutedChatsEmpty: "No chat is muted.",
			notifyMutedHint: "Mute a chat or a workspace from its own menu; here the sound comes back.",
			notifyMutedMark: "Notifications are muted for this chat",
			notifyMutedProblem: "The mute list could not be read: ",
			notifyMutedFailed: "Could not change notifications",
			notifyMutedMute: "Mute",
			notifyMutedUnmute: "Unmute",
			notifyMuteMenu: "Mute notifications",
			notifyUnmuteMenu: "Unmute notifications",
			notifyMuteChatDone: "This chat is muted",
			notifyUnmuteChatDone: "This chat is unmuted",
			notifyMuteWorkspaceDone: "This workspace is muted",
			notifyUnmuteWorkspaceDone: "This workspace is unmuted",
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
			telegramTitle: "Telegram bot",
			telegramIntro: "The bot that talks to this workspace from Telegram. Create it with @BotFather, then paste the token it gives you. The token is stored on this machine and is never shown again.",
			telegramTokenLabel: "Bot token",
			telegramTokenPlaceholder: "123456789:AA…",
			telegramTokenStored: "Saved token: ",
			telegramTokenMissing: "No bot token saved yet.",
			telegramTokenFromEnv: "The token comes from the environment or .env.",
			telegramBotKnown: "Connected bot: ",
			telegramSave: "Save and connect",
			telegramSaving: "Checking the token…",
			telegramCheck: "Check",
			telegramChecking: "Checking…",
			telegramForget: "Disconnect",
			telegramSaved: "Saved. The token is valid and the bot can start.",
			telegramForgotten: "The token was removed; the bot is stopped.",
			telegramSaveFailed: "Could not save the token",
			telegramCheckOk: "Telegram accepted this token.",
			telegramCheckMissing: "Enter a token first.",
			telegramCheckHint: "Saving asks Telegram who the bot is, so a wrong token is refused here instead of failing silently later. Delete the field and save to stop using the bot.",
			telegramUnwritable: "This composition mounts a read-only credential store, so the token cannot be saved here.",
			telegramFromEnv: "Taken from the environment or .env; saving here overrides it.",
			telegramUsersLabel: "Allowed Telegram accounts",
			telegramUsersHint: "One numeric id per line; # starts a comment. The bot answers nobody else, and an empty list closes it. Send /start to @userinfobot to learn your own id.",
			telegramUsersPlaceholder: "123456789",
			telegramUsersSave: "Save accounts",
			telegramUsersSaving: "Saving…",
			telegramUsersSaved: "The list is saved.",
			telegramUsersFailed: "Could not save the list",
			telegramUsersEmpty: "No account is allowed yet, so the bot answers no one.",
			telegramUsersProblem: "The stored list cannot be read: ",
			telegramWebhookLabel: "Delivery",
			telegramWebhookReady: "Telegram delivers to this Host.",
			telegramWebhookNone: "Telegram has no webhook for this bot yet, so nothing is delivered. Saving the token again registers one.",
			telegramWebhookElsewhere: "Telegram delivers to another address: ",
			telegramWebhookUnknown: "Could not ask Telegram where it delivers.",
			telegramWebhookUnavailable: "No public address is configured, so deliveries cannot be received. Set ",
			telegramWebhookError: "Delivery is not arranged: ",
			telegramWebhookWanted: "Wanted address: ",
			telegramEchoLabel: "Mirror to Telegram",
			telegramEchoHint: "Also copy prompts typed outside Telegram, and the final answer of those turns, into this chat. A prompt typed in Telegram is answered here either way. Only chats bound to Telegram are mirrored; the setting takes effect on the next message.",
			telegramEchoOn: "Mirroring is on",
			telegramEchoOff: "Mirroring is off",
			telegramEchoEnable: "Turn on",
			telegramEchoDisable: "Turn off",
			telegramEchoFailed: "Could not change mirroring",
			gesturesTitle: "Gestures and Back",
			gesturesIntro: "Swipes and the in-app Back button. Each switch takes effect immediately, without a reload.",
			gesturesOn: "On",
			gesturesOff: "Off",
			gesturesEnable: "Turn on",
			gesturesDisable: "Turn off",
			gesturesFailed: "Could not save the gesture setting",
			gesturesEdgeLabel: "Swipe from the left edge",
			gesturesEdgeHint: "From the left edge to the right opens the chat list, and a swipe back closes it. Off, a right swipe in that strip does not open the list, even when swipe-anywhere is on. A left swipe there still closes an open list.",
			gesturesAnywhereLabel: "Swipe anywhere",
			gesturesAnywhereHint: "A right swipe that starts anywhere on the screen opens the chat list. A wide table or a code block keeps its own horizontal scroll, and the leftmost strip in iPhone Safari is left to the system.",
			gesturesRightPanelLabel: "Swipe from right to left",
			gesturesRightPanelHint: "A swipe from right to left opens the session panel when a chat is on screen: from the right edge, from the middle, and with two fingers on a trackpad. Off, that swipe does not open the panel. A swipe to the right still opens the chat list, and a panel that is already open still closes.",
			gesturesTrackpadLabel: "Trackpad swipe",
			gesturesTrackpadHint: "Two fingers to the right open the sidebar, two fingers to the left close it. The next swipe does not wait out the previous flick or a vertical scroll. An ordinary vertical scroll of the chat is not cancelled.",
			gesturesBackLabel: "Back inside the app",
			gesturesBackHint: "In an installed app, or in a phone browser, Back closes the top layer or returns to the chat list. With nothing to close, Back is handled by the browser. A wide browser tab and the Desktop window keep the ordinary Back.",
			gesturesSettingsLabel: "Settings sections",
			gesturesSettingsHint: "While Settings is open, a horizontal swipe moves to the next or previous section. Plugins is skipped. The first and last sections stop there, and the chat list does not open. If the section list and the buttons disagree, the swipe does nothing.",
			fileDownload: "Download",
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
			notifyTestSent: "Браузер принял проверочное уведомление. Если баннер не появился, его может задерживать система: проверьте настройки уведомлений на устройстве.",
			notifyTestRefused: "Ничего не показано: браузер отказал странице в уведомлении. Проверьте настройки сайта и перезагрузите страницу.",
			notifyTestUnavailable: "Ничего не показано: в этом браузере уведомления здесь недоступны.",
			notifyTestNoWorker: "Ничего не показано: странице не удалось зарегистрировать служебный worker уведомлений. Ему нужна ссылка по HTTPS — адрес tailnet или Funnel; по обычному Wi-Fi адресу он не регистрируется.",
			notifyLimit: "Уведомления при закрытой странице требуют фоновой доставки — включите её ниже; сначала браузер должен разрешить уведомления. На iPhone и iPad добавьте страницу на экран «Домой», иначе система ничего не покажет.",
			notifyPushTitle: "Фоновая доставка",
			notifyPushHint: "Уведомление отправляет сам хост через push-службу браузера, поэтому оно приходит и с закрытой, свёрнутой или спящей страницей. Нужна HTTPS-ссылка — tailnet или Funnel — и разрешение браузера.",
			notifyPushOn: "Этот браузер подписан",
			notifyPushOff: "Этот браузер не подписан",
			notifyPushEnable: "Подписать браузер",
			notifyPushDisable: "Отписать",
			notifyPushTest: "Прислать фоновую проверку",
			notifyPushTestSent: "Хост отправил уведомление через push-службу. Если ничего не появилось, проверьте, не задерживает ли уведомления система.",
			notifyPushNeedsHttps: "Фоновой доставке нужна HTTPS-ссылка на рабочее пространство — адрес tailnet или Funnel. По обычному Wi-Fi адресу нужный worker не регистрируется.",
			notifyPushNoKey: "Хост ещё не создал ключ для push; перезагрузите страницу и попробуйте снова.",
			notifyPushFailed: "Подписку не удалось сохранить. Посмотрите журнал хоста и попробуйте ещё раз.",
			notifySystemHint: "В приложении на компьютере показ баннера решает система: разрешите уведомления для DeepSeek Harness в «Системных настройках» → «Уведомления» на macOS или в «Параметрах» → «Система» → «Уведомления» на Windows.",
			notifyMutedTitle: "Заглушённые чаты и области",
			notifyMutedIntro: "Из заглушённого чата или рабочей области не приходит ни баннера здесь, ни push на телефон, ни зеркала в Telegram. Исключение одно — ответ на промпт, написанный в самом Telegram. Запросы подтверждения и вопросы молчат здесь и в push; в списке чат остаётся непрочитанным.",
			notifyMutedWorkspacesLabel: "Рабочие области",
			notifyMutedChatsLabel: "Заглушённые чаты",
			notifyMutedWorkspacesEmpty: "На этом хосте ещё нет рабочих областей.",
			notifyMutedChatsEmpty: "Ни один чат не заглушён.",
			notifyMutedHint: "Заглушить чат или рабочую область можно в их меню; здесь уведомления возвращаются.",
			notifyMutedMark: "Уведомления из этого чата отключены",
			notifyMutedProblem: "Список заглушённых не читается: ",
			notifyMutedFailed: "Не удалось изменить настройку уведомлений",
			notifyMutedMute: "Отключить",
			notifyMutedUnmute: "Включить",
			notifyMuteMenu: "Отключить уведомления",
			notifyUnmuteMenu: "Включить уведомления",
			notifyMuteChatDone: "Уведомления из этого чата отключены",
			notifyUnmuteChatDone: "Уведомления из этого чата снова включены",
			notifyMuteWorkspaceDone: "Уведомления из этой рабочей области отключены",
			notifyUnmuteWorkspaceDone: "Уведомления из этой рабочей области снова включены",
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
			telegramTitle: "Telegram-бот",
			telegramIntro: "Бот, через который можно работать с этим пространством из Telegram. Создайте его у @BotFather и вставьте выданный токен. Токен хранится на этом компьютере и больше не показывается.",
			telegramTokenLabel: "Токен бота",
			telegramTokenPlaceholder: "123456789:AA…",
			telegramTokenStored: "Сохранённый токен: ",
			telegramTokenMissing: "Токен бота ещё не сохранён.",
			telegramTokenFromEnv: "Токен взят из окружения или .env.",
			telegramBotKnown: "Подключённый бот: ",
			telegramSave: "Сохранить и подключить",
			telegramSaving: "Проверяю токен…",
			telegramCheck: "Проверить",
			telegramChecking: "Проверяю…",
			telegramForget: "Отключить",
			telegramSaved: "Сохранено. Токен верный, бот может работать.",
			telegramForgotten: "Токен удалён, бот остановлен.",
			telegramSaveFailed: "Не удалось сохранить токен",
			telegramCheckOk: "Telegram принял этот токен.",
			telegramCheckMissing: "Сначала введите токен.",
			telegramCheckHint: "При сохранении плагин спрашивает у Telegram, чей это бот, поэтому неверный токен отклоняется сразу, а не молчит потом. Чтобы отключить бота, очистите поле и сохраните.",
			telegramUnwritable: "В этой конфигурации хранилище секретов только для чтения, сохранить токен здесь нельзя.",
			telegramFromEnv: "Значение взято из окружения или .env; сохранение здесь его переопределит.",
			telegramUsersLabel: "Разрешённые аккаунты Telegram",
			telegramUsersHint: "По одному числовому id в строке; # начинает комментарий. Другим бот не отвечает, а с пустым списком он закрыт. Свой id можно узнать у @userinfobot по команде /start.",
			telegramUsersPlaceholder: "123456789",
			telegramUsersSave: "Сохранить аккаунты",
			telegramUsersSaving: "Сохраняю…",
			telegramUsersSaved: "Список сохранён.",
			telegramUsersFailed: "Не удалось сохранить список",
			telegramUsersEmpty: "Пока не разрешён ни один аккаунт, поэтому бот никому не отвечает.",
			telegramUsersProblem: "Сохранённый список не читается: ",
			telegramWebhookLabel: "Доставка",
			telegramWebhookReady: "Telegram доставляет обновления на этот Host.",
			telegramWebhookNone: "Webhook у бота ещё не задан, поэтому обновления не приходят. Сохранение токена ещё раз его зарегистрирует.",
			telegramWebhookElsewhere: "Telegram доставляет на другой адрес: ",
			telegramWebhookUnknown: "Не удалось спросить у Telegram, куда он доставляет.",
			telegramWebhookUnavailable: "Публичный адрес не задан, поэтому обновления получить нельзя. Задайте ",
			telegramWebhookError: "Доставка не настроена: ",
			telegramWebhookWanted: "Нужный адрес: ",
			telegramEchoLabel: "Зеркало в Telegram",
			telegramEchoHint: "Также присылать сюда промпты, набранные не в Telegram, и финальный ответ таких ходов. На промпт, написанный в Telegram, ответ приходит в любом случае. Зеркалятся только чаты, привязанные к Telegram; настройка действует со следующего сообщения.",
			telegramEchoOn: "Зеркало включено",
			telegramEchoOff: "Зеркало выключено",
			telegramEchoEnable: "Включить",
			telegramEchoDisable: "Выключить",
			telegramEchoFailed: "Не удалось переключить зеркало",
			gesturesTitle: "Жесты и «Назад»",
			gesturesIntro: "Свайпы и кнопка «Назад» внутри приложения. Каждый переключатель действует сразу, без перезагрузки.",
			gesturesOn: "Включено",
			gesturesOff: "Выключено",
			gesturesEnable: "Включить",
			gesturesDisable: "Выключить",
			gesturesFailed: "Не удалось сохранить настройку жеста",
			gesturesEdgeLabel: "Свайп от левого края",
			gesturesEdgeHint: "От левого края вправо открывает список чатов, свайп обратно его закрывает. Выключенный, свайп вправо из этой полосы не открывает список, даже если свайп в любом месте включён. Свайп влево оттуда по-прежнему закрывает открытый список.",
			gesturesAnywhereLabel: "Свайп в любом месте",
			gesturesAnywhereHint: "Свайп вправо из любого места экрана открывает список чатов. Широкая таблица и блок кода сохраняют свою горизонтальную прокрутку, а узкая полоса у левого края в Safari на iPhone остаётся системе.",
			gesturesRightPanelLabel: "Свайп справа налево",
			gesturesRightPanelHint: "Свайп справа налево открывает правую панель сессии, когда на экране чат: от правого края, из середины и двумя пальцами на тачпаде. Выключенный, этот свайп панель не вызывает. Свайп вправо по-прежнему открывает список чатов, а уже открытая панель закрывается как раньше.",
			gesturesTrackpadLabel: "Свайп на тачпаде",
			gesturesTrackpadHint: "Два пальца вправо открывают боковую панель, два пальца влево закрывают её. Следующий свайп не ждёт, пока затихнет предыдущий взмах или вертикальная прокрутка. Обычная вертикальная прокрутка чата не отменяется.",
			gesturesBackLabel: "«Назад» внутри приложения",
			gesturesBackHint: "В установленном приложении и в браузере телефона «Назад» закрывает верхний слой или возвращает к списку чатов. На основном экране жест обрабатывает браузер. Широкая вкладка и окно Desktop оставляют обычный «Назад».",
			gesturesSettingsLabel: "Разделы настроек",
			gesturesSettingsHint: "Пока открыты настройки, горизонтальный свайп переходит к следующему или предыдущему разделу. «Плагины» пропускаются. На первом и последнем разделе жест останавливается и не открывает список чатов. Если список разделов и кнопки не сходятся, свайп ничего не делает.",
			fileDownload: "Скачать",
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
textarea.ma_input{resize:vertical;min-height:64px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.ma_download{align-items:center;justify-content:center;gap:4px;display:inline-flex;flex:none;min-width:32px;min-height:32px;padding:0 6px;border:none;border-radius:var(--dsw-radius-md);background:none;color:var(--dsw-alias-label-secondary);text-decoration:none;cursor:pointer}
.ma_download:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.ma_download:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
@media (max-width:480px){.ma_download_label{display:none}}
.ma_download_label{font-size:12px;line-height:16px}
/* The muted mark sits in the row's own 16px trailing cell, so it must not take
 * space from the title or the time; the muted name in the card is the only
 * element there that may grow, and it truncates instead of wrapping a row. */
.ma_muted_mark{display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);line-height:0}
.ma_muted_row{align-items:center;justify-content:space-between;gap:8px;display:flex;min-width:0}
.ma_muted_row .ma_status{flex:1;min-width:0}
.ma_muted_row .ma_button{flex:none}
.ma_muted_name{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
/*
 * Below 768px the shell opens the right session panel across the whole viewport
 * (inline width calc(100vw + 1px), no grid track). That fullscreen panel is what
 * the folded cover needs. Oppo Find N6, from the maker's spec: cover 2616×1140 at
 * 431 ppi, portrait logical width 1140×160/431 ≈ 423 CSS px; inner 2480×2248 at
 * 412 ppi, portrait logical width 2248×160/412 ≈ 873 CSS px. Half of the cover
 * is too narrow to read. 600 CSS px sits in the gap, so from there until the
 * shell's own 768px column the open panel keeps the right half and the chat the
 * left. At 873px the shell already draws that column itself. !important is
 * required: both values are inline styles.
 * The width rule also applies while the panel is shut, so the slide distance
 * stays half a viewport. The grid rule waits for data-sidebar-right-open, so a
 * shut panel does not squeeze the chat. The frame transition eases that squeeze
 * with the same duration the shell uses for the slide.
 * Two horizontal viewport segments mean the hinge splits the screen: the panel
 * takes the right segment instead of a raw half, hinge gap included. The cover
 * has one segment and stays fullscreen.
 */
[data-sidebar-drawer]{transition:grid-template-columns var(--ds-transition-duration-slow) var(--ds-ease-in-out)}
@media (prefers-reduced-motion:reduce){[data-sidebar-drawer]{transition:none}}
@media (min-width:600px){
[data-sidebar-drawer] [data-sidebar-right-panel="fullscreen"]{--dsh-sidebar-right-panel-width:50vw !important}
[data-sidebar-drawer]:has([data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]){grid-template-columns:0px minmax(0,1fr) 50vw !important}
}
@media (min-width:600px) and (horizontal-viewport-segments:2){
[data-sidebar-drawer] [data-sidebar-right-panel="fullscreen"]{--dsh-sidebar-right-panel-width:env(viewport-segment-width 1 0, 50vw) !important}
[data-sidebar-drawer]:has([data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]){grid-template-columns:0px minmax(0,1fr) env(viewport-segment-width 1 0, 50vw) !important}
}
`;

		/** Inject this module's stylesheet once; the shell does not know about plugin CSS. */
		function ensureStyles() {
			const tagId = "@local/dsh-mobile-access/Section.css";
			if (typeof document === "undefined") return;
			let tag = document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`);
			if (tag === null) {
				tag = document.createElement("style");
				tag.dataset.plugin = "@local/dsh-mobile-access";
				tag.dataset.pluginCss = tagId;
				document.head.appendChild(tag);
			}
			// A second apply (plugin reload) must replace the sheet: the first
			// visit would otherwise keep the width the shell inlined.
			if (tag.textContent !== css) tag.textContent = css;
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
			return postJson(OAUTH_ROUTE, body);
		}

		/**
		 * The six gesture switches, and nothing else.
		 *
		 * The status route also carries them, but that answer is the links, the
		 * QR and the bot. The page asks for the switches on their own route so
		 * a gesture refresh is not a full publication read.
		 *
		 * @returns the stored flags, or undefined when the answer has none.
		 */
		async function readStoredGestures() {
			const response = await fetch(new URL(GESTURES_ROUTE, document.baseURI).href, {
				method: "GET",
				headers: { accept: "application/json" },
				cache: "no-store",
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const body = await response.json();
			if (body === null || typeof body !== "object") throw new Error("malformed gestures");
			return body.gestures;
		}

		/**
		 * POST one JSON body to an exact route of this plugin.
		 *
		 * The answer's own `ok` is returned rather than thrown: a refused check is a
		 * normal outcome the card renders, and only a transport failure is an error.
		 *
		 * @param route - route relative to the document base.
		 * @param body - JSON body.
		 * @returns the parsed answer.
		 */
		async function postJson(route, body) {
			const response = await fetch(new URL(route, document.baseURI).href, {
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
		 * The notification worker, served by the host half at the origin root.
		 *
		 * Absolute rather than relative to the document base: the worker is there to
		 * cover the whole app, and a relative name would follow whichever page
		 * happened to open it.
		 */
		const SERVICE_WORKER_PATH = "/sw.js";

		/** How long a page waits for a just-registered worker to become active. */
		const WORKER_READY_TIMEOUT_MS = 4000;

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
		 * Registration state of the notification worker.
		 *
		 * Only there to make registration happen once per page: `apply()` asks for it
		 * and a second `register` call would only queue a redundant update check.
		 */
		let workerState = "idle";

		/**
		 * `navigator.serviceWorker`, or undefined where this origin cannot have one.
		 *
		 * A worker is bound to an HTTP(S) origin: the Desktop window serves the app
		 * from `dsh-app://app`, where there is nothing to register and a failed
		 * attempt would only fill the console; a plain-HTTP page on the Wi-Fi bridge
		 * is not a secure context, so the browser hides the container entirely.
		 */
		function notificationWorker() {
			try {
				const scheme = window.location.protocol;
				if (scheme !== "https:" && scheme !== "http:") return undefined;
				return navigator.serviceWorker ?? undefined;
			} catch {
				return undefined;
			}
		}

		/**
		 * Register the notification worker, once per page.
		 *
		 * Called on every load rather than only where it is needed: the browser checks
		 * a registered worker for an update on each registration, and the host serves
		 * the script with `no-cache`, so a fixed worker reaches an open page instead of
		 * waiting out whatever the browser cached. The page path still works where this
		 * does nothing, because those browsers allow `new Notification()`.
		 */
		function registerNotificationWorker() {
			const container = notificationWorker();
			if (container === undefined || workerState !== "idle") return;
			workerState = "registering";
			try {
				container.register(SERVICE_WORKER_PATH).then(
					() => { workerState = "ready"; },
					(error) => {
						workerState = "failed";
						console.warn("[mobile-access] notification worker unavailable:", error);
					},
				);
			} catch (error) {
				workerState = "failed";
				console.warn("[mobile-access] notification worker unavailable:", error);
			}
		}

		/**
		 * The registration's `showNotification`, once its worker is active.
		 *
		 * `ready` waits for exactly that, and it never rejects; the timeout keeps a
		 * worker that is still installing from holding the notification forever.
		 */
		function activeRegistration() {
			const container = notificationWorker();
			if (container === undefined) return Promise.resolve(undefined);
			return new Promise((resolve) => {
				const timer = setTimeout(() => resolve(undefined), WORKER_READY_TIMEOUT_MS);
				container.ready.then(
					(registration) => { clearTimeout(timer); resolve(registration); },
					() => { clearTimeout(timer); resolve(undefined); },
				);
			});
		}

		/** Host route that stores and tests this browser's push subscription. */
		const PUSH_ROUTE = "api/mobile-access/push";

		/**
		 * Host route that reads the muted chats and workspaces, and changes them.
		 *
		 * Apart from the status route because a status `GET` also republishes the
		 * links: this page reads the mute list on load and every time it comes back
		 * to the foreground, and a mute read must not cost a Tailscale call.
		 */
		const MUTE_ROUTE = "api/mobile-access/notifications";

		/**
		 * The mute list this page holds, and the subscribers that draw from it.
		 *
		 * One copy for the menus, the row markers, the notification card and the
		 * notifier. A mute pressed in a menu has to reach the banner decision of the
		 * next finished turn without a reload, and four copies would be three
		 * chances to disagree.
		 */
		let muteFacts = null;
		let muteRevision = 0;
		const muteSubscribers = new Set();

		/**
		 * Clean one block of the Host's answer.
		 *
		 * Everything is copied into plain arrays and objects: the card renders from
		 * this value, and a shape this plugin did not write must not reach React as a
		 * truthy non-list or a missing field.
		 *
		 * @param value - the `notifications` block of a Host answer.
		 * @returns the block in the shape this page renders, or undefined when absent.
		 */
		function normalizeMuteFacts(value) {
			if (value === null || typeof value !== "object") return undefined;
			const ids = (list) => Array.isArray(list)
				? list.filter((id) => typeof id === "string" && id !== "")
				: [];
			const named = (list, withMuted) => Array.isArray(list)
				? list.flatMap((entry) => entry !== null && typeof entry === "object" && typeof entry.id === "string" && entry.id !== ""
					? [{
						id: entry.id,
						title: typeof entry.title === "string" ? entry.title : "",
						...(withMuted ? { muted: entry.muted === true } : {}),
					}]
					: [])
				: [];
			return {
				sessions: ids(value.sessions),
				workspaces: ids(value.workspaces),
				effective: ids(value.effective),
				workspaceList: named(value.workspaceList, true),
				mutedChats: named(value.mutedChats, false),
				problem: typeof value.problem === "string" && value.problem !== "" ? value.problem : undefined,
			};
		}

		/**
		 * Replace the page's copy of the mute list and tell every reader.
		 *
		 * @param value - the `notifications` block, as the Host reported it.
		 * @returns the stored block, or undefined when the value was not one.
		 */
		function applyMuteFacts(value) {
			const facts = normalizeMuteFacts(value);
			if (facts === undefined) return undefined;
			muteFacts = facts;
			muteRevision += 1;
			for (const subscriber of [...muteSubscribers]) {
				try {
					subscriber();
				} catch {
					// One broken listener must not keep the others from the new list.
				}
			}
			return facts;
		}

		/**
		 * Listen for mute-list changes.
		 * @param subscriber - called after every change.
		 * @returns the unsubscribe.
		 */
		function subscribeMute(subscriber) {
			muteSubscribers.add(subscriber);
			return () => { muteSubscribers.delete(subscriber); };
		}

		/**
		 * Re-render a component whenever the mute list changes.
		 *
		 * @returns the revision, so an effect can depend on it rather than on an
		 * object whose identity changes between renders.
		 */
		function useMuteRevision() {
			const [revision, setRevision] = React.useState(muteRevision);
			React.useEffect(() => subscribeMute(() => setRevision(muteRevision)), []);
			return revision;
		}

		/**
		 * Read the mute list from the Host.
		 *
		 * @param signal - optional cancellation; a menu that closes while the answer
		 * is still travelling must not update the page from a popup nobody sees.
		 * @returns the block the Host reported.
		 */
		async function readMuteFacts(signal) {
			const response = await fetch(new URL(MUTE_ROUTE, document.baseURI).href, {
				method: "GET",
				headers: { accept: "application/json" },
				cache: "no-store",
				signal,
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const body = await response.json();
			if (body === null || typeof body !== "object") throw new Error("malformed notifications");
			const facts = normalizeMuteFacts(body.notifications);
			if (facts === undefined) throw new Error("malformed notifications");
			return facts;
		}

		/**
		 * The page's workspace snapshot, where the workspace controller is composed.
		 * @param ctx - browser plugin context.
		 * @returns the snapshot, or undefined.
		 */
		function workspaceSnapshotOf(ctx) {
			return serviceOf(ctx, "workspaces")?.list?.getSnapshot?.();
		}

		/**
		 * Whether a chat's notifications are off right now.
		 *
		 * A chat is muted by its own id, by any workspace that accounts for it, or —
		 * for a chat the page's snapshot does not know yet, such as one archived into
		 * a muted workspace — by the `effective` list the Host computed.
		 *
		 * @param sessionId - the chat that is about to announce something.
		 * @param workspaces - the page's workspace snapshot, when it has one.
		 * @returns whether the notification must stay silent.
		 */
		function isMutedSession(sessionId, workspaces) {
			const facts = muteFacts;
			if (facts === null) return false;
			if (facts.sessions.includes(sessionId)) return true;
			if (facts.workspaces.length === 0) return false;
			const items = Array.isArray(workspaces?.items) ? workspaces.items : [];
			for (const workspace of items) {
				if (!facts.workspaces.includes(workspace.workspaceId)) continue;
				if (Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) return true;
			}
			return facts.effective.includes(sessionId);
		}

		/**
		 * Ask the Host to mute or unmute one chat or workspace.
		 *
		 * The answer carries the whole list, which is applied before returning: the
		 * marker, the card and the next banner decision all read this copy.
		 *
		 * @param change - `{ action, kind, id }`.
		 * @returns the Host's answer.
		 */
		async function postMute(change) {
			const answer = await postJson(MUTE_ROUTE, change);
			if (answer.ok === true) applyMuteFacts(answer.notifications);
			return answer;
		}

		/**
		 * How long after load the page arms background delivery.
		 *
		 * Long enough for the worker registration and the status read to settle, short
		 * enough that closing the app straight after opening it still subscribes.
		 */
		const ARM_DELAY_MS = 1200;

		/**
		 * The shortest gap between two arming attempts.
		 *
		 * Waking a phone fires `focus` and `visibilitychange` together, and a lock
		 * screen can repeat that several times a minute. A minute is short enough to
		 * repair an endpoint the OS revoked, and long enough not to chat with the Host
		 * every time the screen turns on.
		 */
		const ARM_INTERVAL_MS = 60_000;

		/**
		 * Whether this page can receive a notification with no page running.
		 *
		 * Two separate conditions, both about the origin rather than the browser's
		 * version: a worker has to be registrable (HTTPS, or localhost) and the Push
		 * API has to be exposed there. A plain-HTTP page on the Wi-Fi bridge has the
		 * first without the second, which is why this is not the same test as
		 * `notificationWorker()`.
		 */
		function pushAvailable() {
			try {
				if (notificationWorker() === undefined) return false;
				if (typeof window.PushManager === "undefined") return false;
				// `pushManager` is an accessor, and reading it off the prototype throws
				// `Illegal invocation` — a getter needs a real registration to answer.
				// Membership in the prototype is the question actually being asked.
				return "pushManager" in ServiceWorkerRegistration.prototype;
			} catch {
				return false;
			}
		}

		/**
		 * Decode the Host's base64url VAPID key.
		 *
		 * `subscribe()` takes the key as bytes. Chrome also takes the bare string,
		 * but Safari reads it as UTF-8 text and then rejects the length, so the bytes
		 * are decoded here once for both.
		 */
		function decodeApplicationKey(value) {
			const text = String(value).replace(/-/g, "+").replace(/_/g, "/");
			const binary = atob(text + "=".repeat((4 - (text.length % 4)) % 4));
			const bytes = new Uint8Array(binary.length);
			for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
			return bytes;
		}

		/** The wire form of a subscription key: base64url without padding. */
		function encodeApplicationKey(buffer) {
			const bytes = new Uint8Array(buffer);
			let binary = "";
			for (const byte of bytes) binary += String.fromCharCode(byte);
			return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		}

		/** The subscription as the Host stores it: endpoint plus the two keys. */
		function subscriptionPayload(subscription) {
			return {
				endpoint: subscription.endpoint,
				keys: {
					p256dh: encodeApplicationKey(subscription.getKey("p256dh")),
					auth: encodeApplicationKey(subscription.getKey("auth")),
				},
			};
		}

		/**
		 * The subscription this browser already holds, or undefined.
		 *
		 * Read from the browser rather than from the Host's count: the count says how
		 * many browsers are subscribed in total, which is not the same question as
		 * whether this one is.
		 */
		async function currentPushSubscription() {
			if (!pushAvailable()) return undefined;
			const registration = await activeRegistration();
			if (registration === undefined || registration.pushManager === undefined) return undefined;
			try {
				return (await registration.pushManager.getSubscription()) ?? undefined;
			} catch (error) {
				console.warn("[mobile-access] could not read the push subscription:", error);
				return undefined;
			}
		}

		/**
		 * The Host's VAPID public key, minting the pair when this is the first ask.
		 *
		 * The status route used to publish the key only after a browser had already
		 * subscribed, which made the first subscription impossible: the button waited
		 * for a key that only a subscription could create. The Host now mints it on
		 * request, so this is the one place that has to ask.
		 *
		 * @param publicKey - the key from the status body, when it already has one.
		 * @returns the key to subscribe with, or undefined when the Host has none.
		 */
		async function ensurePushKey(publicKey) {
			if (typeof publicKey === "string" && publicKey !== "") return publicKey;
			try {
				const answer = await postJson(PUSH_ROUTE, { action: "key" });
				if (answer?.ok === true && typeof answer.push?.publicKey === "string" && answer.push.publicKey !== "") {
					return answer.push.publicKey;
				}
				console.warn("[mobile-access] the host reported no push key:", answer?.message);
			} catch (error) {
				console.warn("[mobile-access] the push key could not be read:", error);
			}
			return undefined;
		}

		/**
		 * Arm background delivery without asking the user to open Settings.
		 *
		 * The switch is on by default and the browser already holds the permission in
		 * the case that matters — a phone the user installed and allowed — but the
		 * subscription itself was only ever made from the Settings button. A phone
		 * that never opened that page therefore got no notifications at all, which is
		 * exactly what was reported. Running here makes "notifications are on" mean
		 * the same thing on every device.
		 *
		 * Silent by design: a phone whose permission was never granted, or an origin
		 * without a worker, has nothing to fix here and must not be nagged. The
		 * return value is for tests.
		 *
		 * @returns `null` when this browser is subscribed, otherwise the reason.
		 */
		let arming = false;
		let armedAt = 0;
		async function armPush() {
			if (arming) return "busy";
			if (!notificationsEnabled()) return "off";
			if (!pushAvailable()) return "unsupported";
			if (notificationPermission() !== "granted") return "permission";
			// Focus and visibility both fire when a phone is unlocked; without this the
			// page would re-post the same subscription for every one of them.
			if (Date.now() - armedAt < ARM_INTERVAL_MS) return "recent";
			arming = true;
			armedAt = Date.now();
			try {
				// An existing subscription still has to be reported: the Host keeps the
				// record, and a phone whose record was cleared would otherwise believe it
				// is subscribed while the Host has nothing to send to.
				return await subscribePush(undefined);
			} finally {
				arming = false;
			}
		}

		/**
		 * Subscribe this browser and hand the subscription to the Host.
		 *
		 * `userVisibleOnly` is not a preference: Chrome rejects a subscription without
		 * it, and every message this Host sends is shown as a banner anyway.
		 *
		 * @param publicKey - the Host's VAPID public key, base64url, from the status route.
		 * @returns `null` when the Host now holds this subscription, otherwise the
		 * reason it does not: `"unsupported"`, `"permission"`, `"no-key"`,
		 * `"no-worker"` or `"failed"`.
		 */
		async function subscribePush(publicKey) {
			if (!pushAvailable()) return "unsupported";
			if (notificationPermission() !== "granted") return "permission";
			// Asked for here rather than demanded of the caller: every path that
			// subscribes — the button, a rotation the worker reported, the automatic
			// arming on a phone — needs a key, and only the Host can mint the first one.
			const applicationKey = await ensurePushKey(publicKey);
			if (applicationKey === undefined) return "no-key";
			const registration = await activeRegistration();
			if (registration === undefined || registration.pushManager === undefined) return "no-worker";
			let subscription;
			try {
				// An existing one is reused: the browser ties it to the same endpoint, and
				// subscribing again would only rotate a subscription the Host already has.
				subscription = await registration.pushManager.getSubscription();
				if (subscription === null || subscription === undefined) {
					subscription = await registration.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: decodeApplicationKey(applicationKey),
					});
				}
			} catch (error) {
				console.warn("[mobile-access] push subscription failed:", error);
				return "failed";
			}
			try {
				const answer = await postJson(PUSH_ROUTE, { action: "subscribe", subscription: subscriptionPayload(subscription) });
				if (answer.ok !== true) {
					console.warn("[mobile-access] the host refused the subscription:", answer.message);
					return "failed";
				}
			} catch (error) {
				console.warn("[mobile-access] the subscription could not be saved:", error);
				return "failed";
			}
			return null;
		}

		/**
		 * Forget this browser's subscription, here first and then on the Host.
		 *
		 * The browser is asked last on purpose: `unsubscribe()` kills the endpoint, and
		 * the Host needs that endpoint to name the row it is dropping.
		 */
		async function unsubscribePush() {
			const subscription = await currentPushSubscription();
			if (subscription === undefined) return;
			try {
				await postJson(PUSH_ROUTE, { action: "unsubscribe", endpoint: subscription.endpoint });
			} catch (error) {
				console.warn("[mobile-access] the host could not drop the subscription:", error);
			}
			try {
				await subscription.unsubscribe();
			} catch (error) {
				console.warn("[mobile-access] the browser kept the subscription:", error);
			}
		}

		/**
		 * Tell the Host this page has already announced a finished turn.
		 *
		 * The Host otherwise waits out its grace and wakes the phone through the push
		 * service, which would arrive as a second banner for an answer already on
		 * screen. Best effort by design: a failed report costs a duplicate that the
		 * shared tag collapses into one.
		 */
		function reportHandled(sessionId) {
			if (typeof sessionId !== "string" || sessionId === "") return;
			void postJson(PUSH_ROUTE, { action: "handled", sessionId }).catch((error) => {
				console.warn("[mobile-access] the host was not told about the notification:", error);
			});
		}

		/**
		 * Show one notification, by whichever route this browser allows.
		 *
		 * The page path comes first because its click handler runs here and can
		 * reveal the chat directly. Android Chrome forbids it outright —
		 * `new Notification()` throws `Illegal constructor. Use
		 * ServiceWorkerRegistration.showNotification() instead.` — and so does iOS
		 * outside a Home Screen app, so there the words are handed to the worker and
		 * the click returns as a `postMessage` (listened for in `apply()`).
		 *
		 * @returns `null` when something was shown, otherwise the reason it was not:
		 * `"permission"`, `"unsupported"`, `"no-worker"` (this page cannot raise one
		 * and has no worker either, which is what a plain-HTTP origin looks like) or
		 * `"failed"` (the worker was there and still refused).
		 */
		async function showAnswerNotification({ title, body, tag, sessionId, onClick }) {
			const permission = notificationPermission();
			if (permission === "unsupported") return "unsupported";
			if (permission !== "granted") return "permission";
			let pageError;
			if (typeof Notification !== "undefined") {
				try {
					const notification = new Notification(title, { body, tag });
					notification.onclick = () => {
						try {
							window.focus();
						} catch {
							// Focusing is best effort; the click still opens the chat below.
						}
						if (typeof onClick === "function") onClick();
						notification.close();
					};
					return null;
				} catch (error) {
					// The one expected failure: a phone, where the constructor is illegal.
					pageError = error;
				}
			}
			if (notificationWorker() === undefined) {
				console.warn("[mobile-access] notification failed:", pageError);
				return "no-worker";
			}
			const registration = await activeRegistration();
			if (registration === undefined) {
				console.warn("[mobile-access] notification worker never became active");
				return "failed";
			}
			try {
				await registration.showNotification(title, {
					body,
					tag,
					data: { sessionId: sessionId ?? "" },
				});
				return null;
			} catch (error) {
				console.warn("[mobile-access] notification failed:", pageError, error);
				return "failed";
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
		 * How far from the left edge a swipe must start to be a drawer pull.
		 *
		 * About a fingertip wide, and narrower than the shell's own margins, so a
		 * deliberate edge swipe is caught without stealing horizontal scrolling from
		 * content that merely starts near the left side.
		 */
		const DRAWER_EDGE_PX = 28;

		/**
		 * The shortest horizontal run that counts as a swipe, and the least lead it
		 * must hold over the vertical one.
		 *
		 * Without the ratio, a diagonal flick while scrolling an answer would open the
		 * drawer mid-read, which is worse than having no gesture at all.
		 */
		const DRAWER_MIN_RUN_PX = 56;
		const DRAWER_DIRECTION_RATIO = 1.6;

		/**
		 * `true` when the shell's phone drawer is shut, `false` when it is open, and
		 * `undefined` when this layout has no drawer at all.
		 *
		 * Read from the shell's own attributes rather than from window width: the
		 * drawer exists only below 768 px and only without the Windows title bar, and
		 * the shell already states that as `data-sidebar-drawer`. Re-deriving it here
		 * would drift the moment the shell's breakpoint moves.
		 */
		function drawerShut() {
			const frame = document.querySelector("[data-sidebar-drawer]");
			if (frame === null) return undefined;
			return frame.hasAttribute("data-sidebar-collapsed");
		}

		/**
		 * Open the shell's drawer with a swipe from the left edge, and close it with a
		 * swipe back.
		 *
		 * The shell already renders the drawer — below 768 px the sidebar becomes a
		 * modal panel over a mask — but a phone user can only reach it through a
		 * button, which is exactly what a phone user does not look for. The shell
		 * publishes its toggle as the `layout` service, so the gesture asks for a
		 * toggle and keeps no layout state of its own; that also means it works
		 * wherever this plugin is installed, and the same gesture serves the browser
		 * and any wrapper around it.
		 *
		 * Touch events rather than pointer events on purpose: a phone browser owns
		 * horizontal edge gestures for back-navigation and withdraws them with
		 * `touchcancel`, which pointer events do not report as promptly.
		 *
		 * @param ctx - browser plugin context, for the lazy `layout` lookup.
		 * @returns a cleanup that removes every listener it added.
		 */
		function installDrawerSwipe(ctx) {
			return installPanelEdgeSwipe(ctx, resolveView());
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

		/* gestures:pure */
		/**
		 * The six switches, in the order the card and the Host both store them.
		 *
		 * Absent means on: these gestures are how a phone reaches the chat list,
		 * and a missing record must not take that away. Only an explicit `false`
		 * turns one off.
		 */
		const GESTURE_FLAG_KEYS = ["edgeSwipe", "swipeAnywhere", "rightPanelSwipe", "trackpadSwipe", "backInApp", "settingsSwipe"];

		/** Copy for each switch: the label key, then the hint key. */
		const GESTURE_TEXT = {
			edgeSwipe: ["gesturesEdgeLabel", "gesturesEdgeHint"],
			swipeAnywhere: ["gesturesAnywhereLabel", "gesturesAnywhereHint"],
			rightPanelSwipe: ["gesturesRightPanelLabel", "gesturesRightPanelHint"],
			trackpadSwipe: ["gesturesTrackpadLabel", "gesturesTrackpadHint"],
			backInApp: ["gesturesBackLabel", "gesturesBackHint"],
			settingsSwipe: ["gesturesSettingsLabel", "gesturesSettingsHint"],
		};

		/**
		 * The live controller, so the Settings card can drop a listener the moment
		 * its switch lands, without waiting for the page to reload.
		 */
		let gestureControls = null;

		/**
		 * Bumped when the card applies a save. A status read that was already in
		 * flight must not put the old flags back on top of that save.
		 */
		let gestureEpoch = 0;

		/**
		 * How far from the left edge an iPhone Safari tab owns the swipe.
		 *
		 * That strip is the system's Back. Taking it would swallow the gesture
		 * {@link installBackInApp} is meant to answer, so a touch that starts
		 * there is left completely alone.
		 */
		const IOS_SYSTEM_EDGE_PX = 24;
		/** iPhone/iPad Safari tab: app does not own drawer pulls in (24, 52). */
		const IOS_DRAWER_INSET_END_PX = 52;

		/** Horizontal run and lead over the vertical one, shared with the edge swipe. */
		const TOUCH_MIN_RUN_PX = 56;
		const TOUCH_DIRECTION_RATIO = 1.6;

		/**
		 * Trackpad: pixel deltas only, summed for a quarter second. 80px of
		 * horizontal travel, and at least twice the vertical, is one gesture.
		 * A decaying horizontal tail is that gesture's coast, not a new one.
		 * A tick at least this large, and at least {@link WHEEL_COAST_GROWTH}
		 * times the coast's latest tick, or one that reverses, is the next
		 * swipe and is allowed to start at once. A wobble of a pixel, or of
		 * about ten percent, stays the same flick.
		 */
		const WHEEL_WINDOW_MS = 250;
		const WHEEL_MIN_X = 80;
		const WHEEL_AXIS_RATIO = 2;
		const WHEEL_QUIET_MS = 300;
		const WHEEL_COAST_MIN = 12;
		// One flick's samples wander by about a pixel and by about ten percent
		// while they slow down. Half a pixel of growth used to open a new sum,
		// and two such sums finished inside that same tail. 1.5× is past both
		// of those wobbles (ten percent is 1.1×; one pixel on a 12px tick is
		// about 1.08×) and still under the next swipe, which arrives at several
		// times the tail it follows.
		const WHEEL_COAST_GROWTH = 1.5;

		/**
		 * Fill every switch, defaulting each one on.
		 *
		 * @param {object | null | undefined} input - a stored payload or a partial update.
		 * @returns the six flags, each a boolean.
		 */
		function normalizeGestureFlags(input) {
			const source = input != null && typeof input === "object" ? input : {};
			const flags = {};
			for (const key of GESTURE_FLAG_KEYS) flags[key] = source[key] !== false;
			return flags;
		}

		/** @param {object} left @param {object} right */
		function sameGestureFlags(left, right) {
			return GESTURE_FLAG_KEYS.every((key) => left[key] === right[key]);
		}

		/**
		 * Where one touch or wheel sample has got to.
		 *
		 * `pending` is still too short to judge — a tap that drifts a pixel is
		 * not a gesture. `scroll` is a mostly vertical drag, which has to keep
		 * scrolling the feed. A swipe leads the vertical run by {@link TOUCH_DIRECTION_RATIO}.
		 * `right` is a finger moving right.
		 *
		 * @param {{ dx?: number, dy?: number, minRun?: number, ratio?: number }} sample
		 * @returns {{ kind: "pending" | "scroll" | "swipe", direction?: "left" | "right" }}
		 */
		function classifyTouch(sample) {
			const dx = Number(sample?.dx ?? 0);
			const dy = Number(sample?.dy ?? 0);
			const minRun = Number(sample?.minRun ?? TOUCH_MIN_RUN_PX);
			const ratio = Number(sample?.ratio ?? TOUCH_DIRECTION_RATIO);
			const adx = Math.abs(dx);
			const ady = Math.abs(dy);
			if (adx < minRun && ady < minRun) return { kind: "pending" };
			// The same comparison the edge swipe uses: equal-to is still a scroll,
			// so a diagonal flick does not open the list mid-read.
			if (!(adx > ady * ratio)) return { kind: "scroll" };
			return { kind: "swipe", direction: dx > 0 ? "right" : "left" };
		}

		/**
		 * Fold one wheel sample into the trackpad gesture.
		 *
		 * Two fingers moving right under natural scrolling report a negative
		 * `deltaX`; that direction opens the sidebar. `prevent` is true only
		 * once the sample is part of a gesture that has already crossed the
		 * line, or part of that gesture's horizontal coast, so a vertical
		 * scroll of the feed is never cancelled and is not held back waiting
		 * for a decision.
		 *
		 * The coast used to push its quiet window forward on every horizontal
		 * tick, and a vertical run stayed in the sum. A Mac trackpad coasts for
		 * a second or two, so the next swipe was dropped until that stopped,
		 * and a swipe straight after a vertical scroll lost the ratio to the
		 * pixels still in the sum. A tick that is smaller than the coast, one
		 * that merely holds its level, and one that only wobbles by a pixel
		 * or by about ten percent, is still that coast. The next swipe has
		 * to reach {@link WHEEL_COAST_GROWTH} times the coast's latest tick,
		 * and at least {@link WHEEL_COAST_MIN}; the ticks that follow may
		 * hold that new level. A horizontal tick after a vertical sum starts
		 * its own sum too. One sample on its own never finishes that new
		 * sum: a single inertia spike stays the coast.
		 *
		 * @param {object | null} state - the accumulator returned last time.
		 * @param {{ deltaX?: number, deltaY?: number, deltaMode?: number, ctrlKey?: boolean, time?: number }} sample
		 * @returns {{ state: object | null, fire: { direction: "left" | "right" } | null, prevent: boolean }}
		 */
		function classifyWheel(state, sample) {
			const time = Number(sample?.time ?? 0);
			const deltaX = Number(sample?.deltaX ?? 0);
			const deltaY = Number(sample?.deltaY ?? 0);
			// Line and page modes are a mouse wheel, and ctrl is a pinch. Neither
			// is a two-finger pan, and neither may cancel the scroll it belongs to.
			if (Number(sample?.deltaMode) !== 0 || sample?.ctrlKey === true) {
				if (state?.quietUntil && time < state.quietUntil) return { state, fire: null, prevent: false };
				return { state: null, fire: null, prevent: false };
			}
			const absX = Math.abs(deltaX);
			const absY = Math.abs(deltaY);
			const horizontal = deltaX !== 0 && absX >= absY;
			if (state?.quietUntil && time < state.quietUntil) {
				if (!horizontal) return { state, fire: null, prevent: false };
				const coast = Number(state.coast ?? absX);
				const sign = Math.sign(deltaX);
				const sameWay = state.coastSign == null || sign === state.coastSign;
				let burst = Number(state.burst ?? 0);
				let burstY = Number(state.burstY ?? 0);
				let burstN = Number(state.burstN ?? 0);
				let nextCoast = coast;
				// Equals, and a small wobble, are the rest of that flick. A tick
				// that jumps by {@link WHEEL_COAST_GROWTH}, or reverses, starts
				// the next swipe; later ticks of that swipe may hold the new level.
				const growing = sameWay && absX >= WHEEL_COAST_MIN && absX >= coast * WHEEL_COAST_GROWTH;
				const reversing = !sameWay && absX >= WHEEL_COAST_MIN;
				const continuing = burstN > 0 && sameWay && absX >= WHEEL_COAST_MIN && absX + 0.5 >= coast * 0.6;
				if (reversing || growing) {
					burst = deltaX;
					burstY = deltaY;
					burstN = 1;
					nextCoast = absX;
				} else if (continuing) {
					burst += deltaX;
					burstY += deltaY;
					burstN += 1;
					nextCoast = Math.max(coast, absX);
				} else {
					burst = 0;
					burstY = 0;
					burstN = 0;
					nextCoast = absX;
				}
				const burstAbs = Math.abs(burst);
				if (burstN >= 2 && burstAbs >= WHEEL_MIN_X && burstAbs >= WHEEL_AXIS_RATIO * Math.abs(burstY)) {
					return {
						state: {
							quietUntil: time + WHEEL_QUIET_MS,
							sumX: 0,
							sumY: 0,
							startedAt: time,
							coast: absX,
							coastSign: Math.sign(burst) || sign,
							burst: 0,
							burstY: 0,
							burstN: 0,
							peak: absX,
						},
						fire: { direction: burst < 0 ? "right" : "left" },
						prevent: true,
					};
				}
				return {
					state: {
						quietUntil: time + WHEEL_QUIET_MS,
						sumX: 0,
						sumY: 0,
						startedAt: time,
						coast: nextCoast,
						coastSign: sign,
						burst,
						burstY,
						burstN,
						peak: Number(state.peak ?? 0),
					},
					fire: null,
					prevent: true,
				};
			}
			let startedAt = state?.startedAt ?? time;
			let sumX = state?.sumX ?? 0;
			let sumY = state?.sumY ?? 0;
			let peak = Number(state?.peak ?? 0);
			if (state == null || time - startedAt > WHEEL_WINDOW_MS) {
				startedAt = time;
				sumX = 0;
				sumY = 0;
				peak = 0;
			}
			// The vertical run is not part of the swipe that follows it.
			if (horizontal && Math.abs(sumY) > Math.abs(sumX)) {
				startedAt = time;
				sumX = 0;
				sumY = 0;
				peak = 0;
			}
			sumX += deltaX;
			sumY += deltaY;
			peak = Math.max(peak, absX);
			const totalX = Math.abs(sumX);
			const totalY = Math.abs(sumY);
			if (totalX >= WHEEL_MIN_X && totalX >= WHEEL_AXIS_RATIO * totalY) {
				return {
					state: {
						quietUntil: time + WHEEL_QUIET_MS,
						sumX: 0,
						sumY: 0,
						startedAt: time,
						coast: peak,
						coastSign: Math.sign(sumX) || Math.sign(deltaX),
						burst: 0,
						burstY: 0,
						burstN: 0,
						peak,
					},
					fire: { direction: sumX < 0 ? "right" : "left" },
					prevent: true,
				};
			}
			return {
				state: { startedAt, sumX, sumY, quietUntil: 0, peak, coast: 0, coastSign: 0, burst: 0, burstY: 0, burstN: 0 },
				fire: null,
				prevent: false,
			};
		}

		/** @param {object | null | undefined} node */
		function parentOf(node) {
			if (node == null) return null;
			if (Object.prototype.hasOwnProperty.call(node, "parent")) return node.parent;
			return node.parentElement ?? node.parentNode ?? null;
		}

		/**
		 * A control that owns the gesture whatever the direction: typing, a
		 * slider, an editable region, or an author who opted out with
		 * `data-no-swipe`.
		 *
		 * @param {object | null | undefined} node
		 */
		function isGestureField(node) {
			if (node == null || typeof node !== "object") return false;
			if (node.noSwipe === true) return true;
			if (typeof node.getAttribute === "function" && node.getAttribute("data-no-swipe") != null) return true;
			if (node.isContentEditable === true) return true;
			if (node.contentEditable === true || node.contentEditable === "true") return true;
			const tag = String(node.tagName ?? node.tag ?? "").toLowerCase();
			return tag === "input" || tag === "textarea" || tag === "select";
		}

		/**
		 * Whether `node` can still scroll horizontally the way the finger is moving.
		 *
		 * A finger moving right reveals what is to the left, which needs a
		 * `scrollLeft` above zero. A finger moving left needs room the other
		 * way. At the edge in that direction the gesture is free to open the
		 * list; in the middle of a code block it is not.
		 *
		 * @param {object} node
		 * @param {"left" | "right" | undefined} direction
		 */
		/**
		 * The overflow that actually applies, not the inline style.
		 *
		 * A code block's `overflow-x` comes from a class. The inline style is
		 * empty, and treating "no inline value" as scrollable would swallow a
		 * swipe into any ancestor that happens to be wider than its box.
		 * `auto`, `scroll` and the legacy `overlay` are the values that still
		 * have somewhere for the finger to go. A fake node with no view falls
		 * back to `overflowX`, which is how the tests name the same fact.
		 *
		 * @param {object} node
		 * @returns {string}
		 */
		function computedOverflowX(node) {
			const views = [];
			if (node?.ownerDocument?.defaultView != null) views.push(node.ownerDocument.defaultView);
			if (typeof globalThis !== "undefined") views.push(globalThis);
			for (const view of views) {
				if (typeof view?.getComputedStyle !== "function") continue;
				try {
					const value = view.getComputedStyle(node)?.overflowX;
					if (typeof value === "string" && value !== "") return value;
				} catch {
					// Not an Element. The property below is the stand-in.
				}
			}
			if (typeof node?.overflowX === "string" && node.overflowX !== "") return node.overflowX;
			const inline = node?.style?.overflowX;
			if (typeof inline === "string" && inline !== "") return inline;
			return "";
		}

		function canScrollToward(node, direction) {
			if (direction !== "left" && direction !== "right") return false;
			const scrollWidth = Number(node.scrollWidth ?? 0);
			const clientWidth = Number(node.clientWidth ?? 0);
			if (!(scrollWidth > clientWidth + 1)) return false;
			const overflow = computedOverflowX(node);
			if (overflow !== "auto" && overflow !== "scroll" && overflow !== "overlay") return false;
			const scrollLeft = Number(node.scrollLeft ?? 0);
			const max = scrollWidth - clientWidth;
			if (direction === "right") return scrollLeft > 0;
			return scrollLeft < max - 1;
		}

		/**
		 * The nearest ancestor (including the node itself) that should keep this
		 * gesture: a field, or a horizontal scroller with room in `direction`.
		 *
		 * A missing direction only matches fields, which is what a touchstart
		 * knows before the finger has moved.
		 *
		 * @param {object | null | undefined} node
		 * @param {"left" | "right" | undefined} direction
		 * @returns {object | null}
		 */
		function scrollableAncestor(node, direction) {
			const seen = new Set();
			for (let current = node; current != null; current = parentOf(current)) {
				if (seen.has(current)) return null;
				seen.add(current);
				if (isGestureField(current)) return current;
				if (canScrollToward(current, direction)) return current;
			}
			return null;
		}

		/**
		 * Which shell this page is, from facts rather than from globals, so the
		 * table below can be tested without a browser.
		 *
		 * Electron wins even if the window also looks standalone: the Desktop
		 * window must keep the browser's own Back. Standalone is an installed
		 * app. A coarse pointer narrower than the shell's 768px drawer breakpoint
		 * is a phone tab. Everything else is a wide tab, where Back stays the
		 * browser's.
		 *
		 * @param {{ userAgent?: string, directoryPicker?: boolean, displayModeStandalone?: boolean, navigatorStandalone?: boolean, pointerCoarse?: boolean, width?: number }} facts
		 * @returns {"electron" | "standalone" | "tab-mobile" | "tab-wide"}
		 */
		function detectEnv(facts) {
			const ua = String(facts?.userAgent ?? "");
			if (/\bElectron\//.test(ua) || facts?.directoryPicker === true) return "electron";
			if (facts?.displayModeStandalone === true || facts?.navigatorStandalone === true) return "standalone";
			if (facts?.pointerCoarse === true && Number(facts?.width) < 768) return "tab-mobile";
			return "tab-wide";
		}

		/**
		 * An event the HTML spec treats as a user activation, and that we are
		 * willing to arm Back from.
		 *
		 * `isTrusted` is required: the Escape we dispatch to close Settings is a
		 * `keydown` too, and where `navigator.userActivation` is missing a mere
		 * "not false" check would record that synthetic key as a step. Escape
		 * itself is excluded even when trusted, so closing Settings from Back
		 * does not record the close as a further step. A touch `pointerdown`
		 * does not activate, and is not treated as if it did; the `pointerup`,
		 * `click` and `touchend` that follow it do.
		 *
		 * @param {object | null | undefined} event
		 */
		function isActivatingEvent(event) {
			if (event == null || event.isTrusted !== true) return false;
			const type = event.type;
			if (type === "keydown" || type === "keyup") return event.key !== "Escape";
			if (type === "mousedown" || type === "click" || type === "touchend" || type === "pointerup") return true;
			if (type === "pointerdown") return event.pointerType === "mouse";
			return false;
		}

		/**
		 * Whether this event may record one navigation step.
		 *
		 * No event — a `popstate` — never records: pushing from inside
		 * `popstate` is the case the browser drops. How many steps are already
		 * on the stack does not matter; each new screen is its own entry.
		 * Electron and a wide tab are not our Back at all.
		 *
		 * `activationActive` is `navigator.userActivation.isActive` when that
		 * API exists. `false` refuses the push. `undefined` (no API) falls
		 * through to the event itself, which is why {@link isActivatingEvent}
		 * has to be strict on its own.
		 *
		 * @param {{ env?: string, flagOn?: boolean, event?: object | null, activationActive?: boolean }} input
		 */
		function shouldArm(input) {
			if (input?.flagOn !== true) return false;
			if (input.env === "electron" || input.env === "tab-wide") return false;
			if (!isActivatingEvent(input.event)) return false;
			if (input.activationActive === false) return false;
			return true;
		}

		/**
		 * The section a horizontal gesture should select.
		 *
		 * `left` (a finger moving left) is the next section, `right` the
		 * previous one. The ends do not wrap. No marked section is treated as
		 * the first, which is the one a click can establish when the shell did
		 * not set `aria-current`. An empty list does nothing.
		 *
		 * @param {Array<object> | null | undefined} buttons
		 * @param {number} activeIndex - index of the `aria-current` button, or -1.
		 * @param {"left" | "right" | "next" | "prev" | 1 | -1} dir
		 * @returns {number} the index to activate, or -1 to do nothing.
		 */
		function nextSettingsSection(buttons, activeIndex, dir) {
			if (!Array.isArray(buttons) || buttons.length === 0) return -1;
			const forward = dir === "left" || dir === "next" || dir === 1;
			const back = dir === "right" || dir === "prev" || dir === -1;
			if (!forward && !back) return -1;
			if (typeof activeIndex !== "number" || activeIndex < 0 || activeIndex >= buttons.length) return 0;
			const next = activeIndex + (forward ? 1 : -1);
			if (next < 0 || next >= buttons.length) return -1;
			return next;
		}

		/**
		 * Facts {@link detectEnv} needs, read off a view so a test can hand in
		 * a fake window.
		 *
		 * The directory-picker bridge exists only on the Desktop window, which
		 * is why it counts as Electron even when the user-agent string does not
		 * say so.
		 *
		 * @param {object} view
		 */
		function readEnvFacts(view) {
			const nav = view?.navigator ?? {};
			const media = (query) => {
				try {
					if (typeof view?.matchMedia !== "function") return false;
					return view.matchMedia(query)?.matches === true;
				} catch {
					return false;
				}
			};
			return {
				userAgent: String(nav.userAgent ?? ""),
				directoryPicker: view?.window?.__DSH_DIRECTORY_PICKER__ != null,
				displayModeStandalone: media("(display-mode: standalone)"),
				navigatorStandalone: nav.standalone === true,
				pointerCoarse: media("(pointer: coarse)"),
				width: Number(view?.window?.innerWidth ?? 0),
				maxTouchPoints: Number(nav.maxTouchPoints ?? 0),
			};
		}

		/**
		 * iPhone/iPad Safari showing a normal tab, not an installed app and not
		 * the Desktop window. Chrome on iOS carries `CriOS` and is not this.
		 *
		 * @param {object} facts - a {@link detectEnv} input, or the result of {@link readEnvFacts}.
		 */
		function isIosSafariTab(facts) {
			const env = facts?.env ?? detectEnv(facts ?? {});
			if (env === "electron" || env === "standalone") return false;
			const ua = String(facts?.userAgent ?? "");
			const iosDevice = /\b(iPhone|iPad|iPod)\b/.test(ua)
				|| (/Macintosh/.test(ua) && Number(facts?.maxTouchPoints) > 1);
			if (!iosDevice) return false;
			if (/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)) return false;
			return /Safari/.test(ua);
		}

		/** @param {object} facts @param {number} startX */
		function leaveToSystemBack(facts, startX) {
			if (!isIosSafariTab(facts)) return false;
			return startX >= 0 && startX <= IOS_SYSTEM_EDGE_PX;
		}

		/** @param {object | undefined} facts @param {number} startX */
		function fromAppLeftDrawerEdge(facts, startX) {
			const x = Number(startX);
			if (leaveToSystemBack(facts, x)) return false;
			if (isIosSafariTab(facts) && x > IOS_SYSTEM_EDGE_PX && x < IOS_DRAWER_INSET_END_PX) return false;
			if (isIosSafariTab(facts)) {
				return x >= IOS_DRAWER_INSET_END_PX && x < IOS_DRAWER_INSET_END_PX + DRAWER_EDGE_PX;
			}
			return x <= DRAWER_EDGE_PX;
		}

		/** @param {object | undefined} facts @param {number} startX */
		function inIosDrawerDeadZone(facts, startX) {
			if (!isIosSafariTab(facts)) return false;
			const x = Number(startX);
			return x > IOS_SYSTEM_EDGE_PX && x < IOS_DRAWER_INSET_END_PX;
		}

		/** How far from the right edge the iPhone Safari tab owns forward. */
		const RIGHT_PANEL_EDGE_PX = 28;

		/** @param {object} facts @param {number} startX @param {number} width */
		function leaveToSystemForward(facts, startX, width) {
			if (!isIosSafariTab(facts)) return false;
			const edge = Number(width) - IOS_SYSTEM_EDGE_PX;
			return startX >= edge && startX <= Number(width);
		}

		/** @param {object | undefined} facts @param {number} startX @param {number} width */
		function fromAppRightPanelEdge(facts, startX, width) {
			const w = Number(width);
			const x = Number(startX);
			if (!(w > 0)) return false;
			if (leaveToSystemForward(facts, startX, width)) return false;
			if (isIosSafariTab(facts)) {
				const inset = IOS_SYSTEM_EDGE_PX;
				return x >= w - inset - RIGHT_PANEL_EDGE_PX && x < w - inset;
			}
			return x >= w - RIGHT_PANEL_EDGE_PX;
		}

		const OVERLAY_SELECTOR = '[role="dialog"], [data-menu-popup], [role="menu"], [data-model-menu], [data-trigger-menu]';

		/** @param {object | null | undefined} node */
		function isGestureOverlayNode(node) {
			if (node == null || typeof node !== "object") return false;
			if (node.isConnected === false) return false;
			const role = typeof node.getAttribute === "function" ? node.getAttribute("role") : null;
			const modal = typeof node.getAttribute === "function" ? node.getAttribute("aria-modal") : null;
			if (role === "dialog" && modal === "true") {
				const shortcut = typeof node.getAttribute === "function" ? node.getAttribute("data-shortcut-modal") : null;
				if (shortcut === "settings" || shortcut === "sidebar") return false;
				return true;
			}
			if (typeof node.getAttribute === "function" && node.getAttribute("data-menu-popup") != null) return true;
			if (role === "menu") return true;
			if (typeof node.getAttribute === "function" && node.getAttribute("data-model-menu") != null) return true;
			if (typeof node.getAttribute === "function" && node.getAttribute("data-trigger-menu") != null) {
				// DSH ui-input-trigger MenuView (combobox popup over the composer).
				return true;
			}
			if (role === "dialog" && modal !== "true") {
				// ClockPicker and similar: one non-modal dialog hosts several listbox columns.
				if (typeof node.querySelector === "function" && node.querySelector('[role="listbox"]') != null) return true;
			}
			return false;
		}

		/** @param {object | null | undefined} node */
		function nodeClassName(node) {
			if (typeof node?.className === "string") return node.className;
			if (typeof node?.getAttribute === "function") {
				const value = node.getAttribute("class");
				if (typeof value === "string") return value;
			}
			return "";
		}

		/** @param {object | null | undefined} node @param {string} name */
		function hasClass(node, name) {
			if (typeof node?.classList?.contains === "function" && node.classList.contains(name)) return true;
			return nodeClassName(node).split(/\s+/).includes(name);
		}

		/**
		 * Inbox and New chat (the + screen, and the composer's + menu) cover the
		 * conversation. They are dialogs and menus, but the bot list still has to
		 * open and close over them. A field inside those screens keeps its own gesture.
		 *
		 * @param {object | null | undefined} node
		 */
		function panelSwipeKeepsGoing(node) {
			return hasClass(node, "bt-ib-page") || hasClass(node, "bt-newchat") || hasClass(node, "bt-plus-menu");
		}

		/** @param {object | null | undefined} doc @param {object | null | undefined} target */
		function gestureOverlayActive(doc, target) {
			if (settingsRoot(doc) != null) return true;
			const seen = new Set();
			for (let current = target; current != null; current = parentOf(current)) {
				if (seen.has(current)) return false;
				seen.add(current);
				if (panelSwipeKeepsGoing(current)) continue;
				if (isGestureOverlayNode(current)) return true;
			}
			if (doc != null && typeof doc.querySelectorAll === "function") {
				try {
					for (const node of doc.querySelectorAll(OVERLAY_SELECTOR)) {
						if (node?.isConnected === false) continue;
						if (panelSwipeKeepsGoing(node)) continue;
						if (!isGestureOverlayNode(node)) continue;
						return true;
					}
				} catch {
					// A test host may not implement the full selector engine.
				}
			}
			return false;
		}

		/** @param {object | null | undefined} node @param {object | null | undefined} doc */
		function isGestureVetoTarget(node, doc) {
			const seen = new Set();
			for (let current = node; current != null; current = parentOf(current)) {
				if (seen.has(current)) return false;
				seen.add(current);
				if (typeof current.closest === "function" && current.closest("[data-sidebar-right-session]") != null) {
					if (canScrollToward(current, "left") || canScrollToward(current, "right")) return true;
				}
				if (typeof current.classList?.contains === "function" && current.classList.contains("xterm")) return true;
				const tag = String(current.className ?? "");
				if (/\bxterm\b/.test(tag)) return true;
				const touchAction = computedTouchAction(current);
				if (touchAction === "none") return true;
			}
			return false;
		}

		/** @param {object} node */
		function computedTouchAction(node) {
			const views = [];
			if (node?.ownerDocument?.defaultView != null) views.push(node.ownerDocument.defaultView);
			if (typeof globalThis !== "undefined") views.push(globalThis);
			for (const view of views) {
				if (typeof view?.getComputedStyle !== "function") continue;
				try {
					const value = view.getComputedStyle(node)?.touchAction;
					if (typeof value === "string" && value !== "") return value;
				} catch {
					// Not an Element.
				}
			}
			return "";
		}

		/** @param {Document | object | null | undefined} doc */
		function isNarrowDrawer(doc) {
			if (doc == null || typeof doc.querySelector !== "function") return false;
			return doc.querySelector("[data-sidebar-drawer]") != null;
		}

		/**
		 * The Settings dialog, found by role and attribute. A CSS-module class
		 * would silently break on the next shell build; these two are the
		 * contract the shell publishes for the modal.
		 *
		 * @param {Document | object | null | undefined} doc
		 */
		function settingsRoot(doc) {
			if (doc == null || typeof doc.querySelector !== "function") return null;
			return doc.querySelector('[role="dialog"][data-shortcut-modal="settings"]');
		}

		/**
		 * The in-page back control of a settings screen that is not the list.
		 * DS Bot marks it; a shell that has none still closes the whole dialog.
		 *
		 * @param {Document | object | null | undefined} doc
		 */
		function settingsPageBack(doc) {
			const button = settingsRoot(doc)?.querySelector?.("[data-settings-back]");
			if (typeof button?.click !== "function" || button.disabled === true) return null;
			return button;
		}

		/** @param {object | null | undefined} button */
		function buttonCurrent(button) {
			if (button == null) return false;
			if (button.ariaCurrent === true || button.ariaCurrent === "true") return true;
			if (typeof button.getAttribute === "function") return button.getAttribute("aria-current") === "true";
			return false;
		}

		/**
		 * The section buttons, in DOM order, which is the shell's own order.
		 * Only `nav button[type="button"]` inside the dialog — never a class.
		 *
		 * @param {Document | object | Array<object> | null | undefined} root
		 */
		/**
		 * `settings.section` id of the Plugins nav entry. It is a registration
		 * like the others (`ui-plugin-manager` `PANEL_ID`), and selecting it
		 * leaves Settings. The nav button itself carries no id, so the skip
		 * is this id lined up with a button by position, never by its label.
		 */
		const PLUGINS_SECTION_ID = "plugins";

		/**
		 * The nav rows the settings shell shows, in the order it renders them.
		 *
		 * `ctx.slots.entries` is the public ledger (`SlotRegistry.entries`).
		 * The shell reads `settings.section` from it, defaults a missing
		 * `order` to 0, and sorts by `order` with a stable sort. Every row
		 * becomes one button inside `nav`; nothing is filtered out afterwards.
		 * No ledger (a test host that never grew one) returns null, and the
		 * gesture keeps its previous walk. A ledger that cannot be read as
		 * that list returns an empty list, which will not match the buttons.
		 *
		 * @param {object | null | undefined} ctx
		 * @returns {Array<{ id: string, order: number }> | null}
		 */
		function settingsSectionRows(ctx) {
			const read = ctx?.slots?.entries;
			if (typeof read !== "function") return null;
			let raw;
			try {
				raw = read.call(ctx.slots, "settings.section");
			} catch {
				return [];
			}
			if (!Array.isArray(raw)) return [];
			const rows = [];
			for (const entry of raw) {
				const options = entry?.options;
				if (options == null || typeof options !== "object") return [];
				rows.push({
					id: options.id ?? "",
					order: options.order ?? 0,
				});
			}
			rows.sort((a, b) => a.order - b.order);
			return rows;
		}

		/**
		 * Buttons the section gesture may click, paired with the ledger by
		 * position. A length mismatch means the markup and the ledger
		 * diverged, and the gesture does nothing rather than clicking the
		 * wrong button. The plugins row is dropped; the buttons around it
		 * stay in order.
		 *
		 * @param {Array<object>} buttons
		 * @param {Array<{ id: string }> | null | undefined} rows
		 * @returns {Array<object> | null}
		 */
		function settingsWalk(buttons, rows) {
			if (rows == null) return buttons;
			if (!Array.isArray(rows) || rows.length !== buttons.length) return null;
			const walk = [];
			for (let i = 0; i < buttons.length; i += 1) {
				if (rows[i]?.id === PLUGINS_SECTION_ID) continue;
				walk.push(buttons[i]);
			}
			return walk;
		}

		function collectSettingsButtons(root) {
			if (Array.isArray(root)) return root;
			if (root == null) return [];
			const dialog = typeof root.querySelector === "function"
				? (root.querySelector('[role="dialog"][data-shortcut-modal="settings"]') ?? root)
				: root;
			const nav = typeof dialog?.querySelector === "function" ? dialog.querySelector("nav") : null;
			const scope = nav ?? dialog;
			if (scope == null || typeof scope.querySelectorAll !== "function") return [];
			return [...scope.querySelectorAll('button[type="button"]')];
		}

		/**
		 * Move one Settings section and click that button exactly once.
		 *
		 * The click is the same path a press on the button takes; there is no
		 * public "select section" service to call instead.
		 *
		 * @param {Document | object | Array<object>} root
		 * @param {"left" | "right"} dir
		 * @param {Array<{ id: string, order: number }> | null | undefined} rows
		 *   ledger rows already sorted by `order`. Omitted, every collected
		 *   button is a section. Present, a count mismatch clicks nothing.
		 * @returns {number} the index clicked, or -1.
		 */
		function applySettingsSwipe(root, dir, rows) {
			const buttons = collectSettingsButtons(root);
			const walk = settingsWalk(buttons, rows);
			if (walk == null) return -1;
			const active = walk.findIndex((button) => buttonCurrent(button));
			const index = nextSettingsSection(walk, active, dir);
			if (index < 0) return -1;
			const button = walk[index];
			if (button != null && typeof button.click === "function") button.click();
			return buttons.indexOf(button);
		}

		/**
		 * Ask the shell to close Settings.
		 *
		 * Escape is what the shell's modal layer listens for. It is dispatched,
		 * not believed: if the dialog is still mounted afterwards, the mask
		 * (the dialog element itself) is clicked, which is the shell's other
		 * close path. The event is untrusted and is an Escape, so it is not
		 * recorded as a Back step.
		 *
		 * @param {Document | object | null | undefined} doc
		 */
		function closeSettings(doc) {
			const dialog = settingsRoot(doc);
			if (dialog == null) return false;
			if (typeof doc.dispatchEvent === "function") {
				const ViewEvent = doc.defaultView?.KeyboardEvent ?? globalThis.KeyboardEvent;
				const event = typeof ViewEvent === "function"
					? new ViewEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
					: { type: "keydown", key: "Escape", isTrusted: false, bubbles: true };
				doc.dispatchEvent(event);
			}
			if (settingsRoot(doc) != null && typeof dialog.click === "function") dialog.click();
			return true;
		}

		/** @param {object} target @param {string} type @param {Function} fn @param {object | boolean | undefined} options */
		function listen(target, type, fn, options) {
			target.addEventListener(type, fn, options);
			return () => { target.removeEventListener(type, fn, options); };
		}

		/**
		 * `overscroll-behavior-x: none` on the document, so a trackpad swipe
		 * that we recognised does not also navigate the browser backwards.
		 * Removed with the flag: a switched-off gesture must not leave a style
		 * behind.
		 *
		 * @param {object} view
		 * @param {boolean} on
		 */
		function setOverscroll(view, on) {
			const doc = view?.document;
			if (doc == null) return;
			for (const el of [doc.documentElement, doc.body]) {
				if (el == null || el.style == null || typeof el.style.setProperty !== "function") continue;
				if (on) el.style.setProperty("overscroll-behavior-x", "none");
				else el.style.removeProperty("overscroll-behavior-x");
			}
		}

		/** @param {object | undefined} host */
		function resolveView(host) {
			if (host != null && host.window != null) {
				const win = host.window;
				return {
					window: win,
					document: host.document ?? win.document,
					history: host.history ?? win.history,
					navigator: host.navigator ?? win.navigator ?? {},
					location: host.location ?? win.location,
					matchMedia: host.matchMedia ?? (typeof win.matchMedia === "function" ? win.matchMedia.bind(win) : undefined),
					getSelection: host.getSelection ?? (typeof win.getSelection === "function" ? win.getSelection.bind(win) : undefined),
					backState: host.backState,
				};
			}
			return {
				window,
				document,
				history,
				navigator,
				location,
				matchMedia: typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : undefined,
				getSelection: typeof window.getSelection === "function" ? window.getSelection.bind(window) : undefined,
				backState: undefined,
			};
		}

		/** @param {object} ctx */
		function toggleSidebar(ctx) {
			let service;
			try {
				service = ctx.get("layout");
			} catch {
				return false;
			}
			if (service !== undefined && typeof service.toggleSidebar === "function") {
				service.toggleSidebar();
				return true;
			}
			return false;
		}

		/**
		 * DS Bot keeps the shell sidebar collapsed and draws its own column
		 * (`.bt-leftcol`). The shell flag therefore stays "shut" while that
		 * menu is on screen, and a right swipe both opens and closes it.
		 * An on-screen Bot column is the open menu.
		 *
		 * @param {Document | object | null | undefined} doc
		 */
		function botMenuOpen(doc) {
			if (doc == null || typeof doc.querySelector !== "function") return false;
			const column = doc.querySelector(".bt-leftcol:not([data-leaving])");
			if (column == null || typeof column.getAttribute !== "function") return false;
			const mode = column.getAttribute("data-left");
			return mode === "rail" || mode === "open" || mode === "drawer";
		}

		/**
		 * Whether the sidebar column is shut.
		 *
		 * AppFrame in DSH 0.2.3-alpha.2 (`packages/client/ui-layout/src/client/AppFrame.tsx`)
		 * sets `data-sidebar-collapsed` on the frame only while the column is
		 * shut, and `data-sidebar-drawer` on that same frame only below 768px.
		 * There is no `data-sidebar` attribute. An open column is the frame
		 * that owns `[data-rightbar-col]` and does not carry the collapsed
		 * flag. No frame at all is `undefined`: guessing would toggle the
		 * wrong way. DS Bot's own column counts as open: see {@link botMenuOpen}.
		 *
		 * @param {Document | object | null | undefined} doc
		 * @returns {boolean | undefined}
		 */
		function sidebarShut(doc) {
			if (doc == null || typeof doc.querySelector !== "function") return undefined;
			if (botMenuOpen(doc)) return false;
			// Present only while shut, on the frame itself.
			if (doc.querySelector("[data-sidebar-collapsed]") !== null) return true;
			// Always in the frame. Its parent is the frame, open when the
			// collapsed flag is absent.
			const column = doc.querySelector("[data-rightbar-col]");
			if (column != null) {
				const frame = parentOf(column);
				if (frame != null && typeof frame.hasAttribute === "function") {
					return frame.hasAttribute("data-sidebar-collapsed");
				}
			}
			// The phone frame carries this instead of a separate column flag.
			// It is the frame, so the collapsed flag is read on the same node.
			const drawer = doc.querySelector("[data-sidebar-drawer]");
			if (drawer != null && typeof drawer.hasAttribute === "function") {
				return drawer.hasAttribute("data-sidebar-collapsed");
			}
			return undefined;
		}

		/**
		 * A right swipe opens a shut column; a left swipe closes an open one.
		 * The opposite direction is not a toggle, or one swipe would undo itself
		 * the moment the finger came back.
		 *
		 * @param {Document | object} doc
		 * @param {"left" | "right"} direction
		 */
		function menuSwipeWanted(doc, direction) {
			const shut = sidebarShut(doc);
			if (shut === true) return direction === "right";
			if (shut === false) return direction === "left";
			return false;
		}

		/** @param {object} view */
		function textIsSelected(view) {
			let selection;
			try {
				selection = typeof view.getSelection === "function" ? view.getSelection() : undefined;
			} catch {
				return false;
			}
			if (selection == null || selection.isCollapsed !== false) return false;
			if (typeof selection.toString === "function") return selection.toString() !== "";
			return Number(selection.rangeCount) > 0;
		}

		/** @param {object} view */
		function activationOf(view) {
			const box = view.navigator?.userActivation;
			if (box == null) return undefined;
			return box.isActive;
		}

		/**
		 * A right swipe anywhere on the screen opens the list; a left swipe
		 * closes it. The edge-only flag does not use this — it keeps
		 * {@link installDrawerSwipe}, including the same quiet while Settings
		 * is open.
		 *
		 * While Settings is open the swipe belongs to the sections, not to the
		 * list, even if the section flag is off: the list is underneath the
		 * dialog and opening it would be invisible.
		 *
		 * @param {object} ctx
		 * @param {object} view
		 * @param {boolean} edge - whether a right swipe in the left 28px strip may open the drawer.
		 */
		function installMenuTouch(ctx, view, edge, openRight = true) {
			const win = view.window;
			const envFacts = () => readEnvFacts(view);
			let startX = 0;
			let startY = 0;
			let tracking = false;
			let decided = false;
			let origin = null;
			let fromEdge = false;
			const reset = () => {
				tracking = false;
				decided = false;
				origin = null;
				fromEdge = false;
			};
			const onStart = (event) => {
				if (event.touches == null || event.touches.length !== 1) return reset();
				if (gestureOverlayActive(view.document, event.target)) return reset();
				const touch = event.touches[0];
				if (leaveToSystemBack(envFacts(), touch.clientX)) return reset();
				if (inIosDrawerDeadZone(envFacts(), touch.clientX)) return reset();
				fromEdge = edge === false && fromAppLeftDrawerEdge(envFacts(), touch.clientX);
				if (textIsSelected(view)) return reset();
				origin = event.target ?? touch.target ?? null;
				if (isGestureVetoTarget(origin, view.document)) return reset();
				if (scrollableAncestor(origin, undefined) != null) return reset();
				tracking = true;
				startX = touch.clientX;
				startY = touch.clientY;
			};
			const onMove = (event) => {
				if (!tracking || decided) return;
				if (panelSwipeConsumed) return reset();
				const touch = event.touches?.[0];
				if (touch == null) return reset();
				const verdict = classifyTouch({ dx: touch.clientX - startX, dy: touch.clientY - startY });
				if (verdict.kind === "pending") return;
				decided = true;
				if (verdict.kind !== "swipe") return reset();
				if (gestureOverlayActive(view.document, origin)) return reset();
				if (scrollableAncestor(origin, verdict.direction) != null) return reset();
				const state = readPanelGestureState(ctx, view.document);
				const action = panelSwipeAction(state, {
					direction: verdict.direction,
					startX,
					width: win.innerWidth,
					mode: "anywhere",
					fromEdge,
					edgeSwipeOff: edge === false,
					rightPanelSwipe: openRight,
					envFacts: envFacts(),
				});
				if (action != null && executePanelAction(ctx, view.document, action)) recordUserGesture(event);
				reset();
			};
			const passive = { passive: true };
			const stops = [
				listen(win, "touchstart", onStart, passive),
				listen(win, "touchmove", onMove, passive),
				listen(win, "touchcancel", reset, passive),
				listen(win, "touchend", reset, passive),
			];
			return () => { for (const stop of stops) stop(); };
		}

		/**
		 * Two-finger trackpad swipe. The listener is non-passive only so a
		 * recognised gesture can call `preventDefault`; until that moment it
		 * does not, which is what keeps a vertical scroll of the feed moving.
		 *
		 * @param {object} ctx
		 * @param {object} view
		 */
		function installMenuWheel(ctx, view, openRight = true) {
			const win = view.window;
			const envFacts = () => readEnvFacts(view);
			let wheelState = null;
			const sampleTime = (event) => (typeof event.timeStamp === "number" ? event.timeStamp : Date.now());
			const feedQuiet = (event) => {
				if (wheelState?.quietUntil == null) return;
				const time = sampleTime(event);
				if (time >= wheelState.quietUntil) return;
				const deltaX = Number(event.deltaX) || 0;
				wheelState = classifyWheel(wheelState, {
					deltaX,
					deltaY: Number(event.deltaY) || 0,
					deltaMode: event.deltaMode,
					ctrlKey: event.ctrlKey === true,
					time,
				}).state;
			};
			const onWheel = (event) => {
				if (gestureOverlayActive(view.document, event.target)) {
					feedQuiet(event);
					return;
				}
				const deltaX = Number(event.deltaX) || 0;
				const hint = deltaX < 0 ? "right" : deltaX > 0 ? "left" : undefined;
				const target = event.target ?? null;
				if (isGestureVetoTarget(target, view.document)) {
					feedQuiet(event);
					return;
				}
				if (hint !== undefined && scrollableAncestor(target, hint) != null) {
					feedQuiet(event);
					return;
				}
				if (scrollableAncestor(target, undefined) != null) {
					feedQuiet(event);
					return;
				}
				const result = classifyWheel(wheelState, {
					deltaX,
					deltaY: Number(event.deltaY) || 0,
					deltaMode: event.deltaMode,
					ctrlKey: event.ctrlKey === true,
					time: sampleTime(event),
				});
				wheelState = result.state;
				if (result.prevent === true && typeof event.preventDefault === "function") event.preventDefault();
				if (result.fire == null) return;
				const state = readPanelGestureState(ctx, view.document);
				const action = panelSwipeAction(state, {
					direction: result.fire.direction,
					startX: win.innerWidth / 2,
					width: win.innerWidth,
					mode: "anywhere",
					rightPanelSwipe: openRight,
					envFacts: envFacts(),
				});
				if (action != null && executePanelAction(ctx, view.document, action)) recordUserGesture(event);
			};
			return listen(win, "wheel", onWheel, { passive: false });
		}

		/**
		 * Section swipes inside the open Settings dialog. The same classifiers
		 * as the list gesture, and the same quiet window, so one flick moves
		 * one section. An empty button list — the shell changed its markup —
		 * does nothing rather than guessing.
		 *
		 * @param {object} ctx
		 * @param {object} view
		 */
		function installSettingsGestures(ctx, view) {
			const win = view.window;
			let startX = 0;
			let startY = 0;
			let tracking = false;
			let decided = false;
			let origin = null;
			let wheelState = null;
			const reset = () => {
				tracking = false;
				decided = false;
				origin = null;
			};
			const onStart = (event) => {
				if (settingsRoot(view.document) == null) return reset();
				if (event.touches == null || event.touches.length !== 1) return reset();
				const touch = event.touches[0];
				if (leaveToSystemBack(readEnvFacts(view), touch.clientX)) return reset();
				origin = event.target ?? touch.target ?? null;
				if (scrollableAncestor(origin, undefined) != null) return reset();
				tracking = true;
				startX = touch.clientX;
				startY = touch.clientY;
			};
			const onMove = (event) => {
				if (!tracking || decided) return;
				if (settingsRoot(view.document) == null) return reset();
				const touch = event.touches?.[0];
				if (touch == null) return reset();
				const verdict = classifyTouch({ dx: touch.clientX - startX, dy: touch.clientY - startY });
				if (verdict.kind === "pending") return;
				decided = true;
				if (verdict.kind === "swipe" && scrollableAncestor(origin, verdict.direction) == null) {
					if (applySettingsSwipe(view.document, verdict.direction, settingsSectionRows(ctx)) >= 0) recordUserGesture(event);
				}
				reset();
			};
			const onWheel = (event) => {
				if (settingsRoot(view.document) == null) {
					wheelState = null;
					return;
				}
				const deltaX = Number(event.deltaX) || 0;
				const hint = deltaX < 0 ? "right" : deltaX > 0 ? "left" : undefined;
				const target = event.target ?? null;
				if (hint !== undefined && scrollableAncestor(target, hint) != null) {
					wheelState = null;
					return;
				}
				if (scrollableAncestor(target, undefined) != null) {
					wheelState = null;
					return;
				}
				const result = classifyWheel(wheelState, {
					deltaX,
					deltaY: Number(event.deltaY) || 0,
					deltaMode: event.deltaMode,
					ctrlKey: event.ctrlKey === true,
					time: typeof event.timeStamp === "number" ? event.timeStamp : Date.now(),
				});
				wheelState = result.state;
				if (result.prevent === true && typeof event.preventDefault === "function") event.preventDefault();
				if (result.fire != null && applySettingsSwipe(view.document, result.fire.direction, settingsSectionRows(ctx)) >= 0) recordUserGesture(event);
			};
			const passive = { passive: true };
			const stops = [
				listen(win, "touchstart", onStart, passive),
				listen(win, "touchmove", onMove, passive),
				listen(win, "touchcancel", reset, passive),
				listen(win, "touchend", reset, passive),
				listen(win, "wheel", onWheel, { passive: false }),
			];
			return () => { for (const stop of stops) stop(); };
		}

		/**
		 * Edge-only panel swipe. Works on a phone drawer and on a wide column:
		 * a shut column opens from the left strip; an open column closes from
		 * anywhere. The right strip opens the session panel when a chat is on
		 * screen.
		 *
		 * @param {object} ctx
		 * @param {object} view
		 */
		function installPanelEdgeSwipe(ctx, view, openRight = true) {
			const win = view.window;
			const envFacts = () => readEnvFacts(view);
			let startX = 0;
			let startY = 0;
			let tracking = false;
			let decided = false;
			let origin = null;
			const reset = () => {
				tracking = false;
				decided = false;
				origin = null;
			};
			const onStart = (event) => {
				if (event.touches == null || event.touches.length !== 1) return reset();
				if (gestureOverlayActive(view.document, event.target)) return reset();
				const touch = event.touches[0];
				if (leaveToSystemBack(envFacts(), touch.clientX)) return reset();
				if (inIosDrawerDeadZone(envFacts(), touch.clientX)) return reset();
				if (leaveToSystemForward(envFacts(), touch.clientX, win.innerWidth)) return reset();
				const state = readPanelGestureState(ctx, view.document);
				if (state.L === "shut" && touch.clientX > DRAWER_EDGE_PX) {
					if (!fromAppLeftDrawerEdge(envFacts(), touch.clientX)) {
						const nearRight = touch.clientX >= win.innerWidth - DRAWER_EDGE_PX;
						const trackRight = state.session && state.R !== "none";
						const closeROpen = state.R === "open";
						if (!(trackRight && (nearRight || closeROpen))) return reset();
					}
				}
				origin = event.target ?? touch.target ?? null;
				if (isGestureVetoTarget(origin, view.document)) return reset();
				tracking = true;
				startX = touch.clientX;
				startY = touch.clientY;
			};
			const closeFromAnywhere = (action, state, direction) => {
				if (action === "closeL" && state.L === "open") return true;
				if (action === "closeR" && state.R === "open" && direction === "right") return true;
				return false;
			};
			const onMove = (event) => {
				if (!tracking || decided) return;
				const touch = event.touches?.[0];
				if (touch == null) return reset();
				const verdict = classifyTouch({ dx: touch.clientX - startX, dy: touch.clientY - startY });
				if (verdict.kind === "pending") return;
				decided = true;
				if (verdict.kind !== "swipe") return reset();
				const state = readPanelGestureState(ctx, view.document);
				const action = panelSwipeAction(state, {
					direction: verdict.direction,
					startX,
					width: win.innerWidth,
					mode: "edge",
					rightPanelSwipe: openRight,
					envFacts: envFacts(),
				});
				if (closeFromAnywhere(action, state, verdict.direction) && scrollableAncestor(origin, verdict.direction) != null) {
					return reset();
				}
				if (action != null && executePanelAction(ctx, view.document, action)) recordUserGesture(event);
				reset();
			};
			const passive = { passive: true };
			const stops = [
				listen(win, "touchstart", onStart, passive),
				listen(win, "touchmove", onMove, passive),
				listen(win, "touchcancel", reset, passive),
				listen(win, "touchend", reset, passive),
			];
			return () => { for (const stop of stops) stop(); };
		}

		/**
		 * On a narrow screen with the right panel open, a right swipe that
		 * starts in the session panel’s left strip closes R (§3.4).
		 *
		 * @param {object} ctx
		 * @param {object} view
		 */
		function installGuaranteedCloseStrip(ctx, view) {
			const win = view.window;
			let startX = 0;
			let startY = 0;
			let tracking = false;
			let decided = false;
			let startTarget = null;
			const reset = () => {
				tracking = false;
				decided = false;
				startTarget = null;
			};
			const onStart = (event) => {
				if (event.touches == null || event.touches.length !== 1) return reset();
				const touch = event.touches[0];
				const state = readPanelGestureState(ctx, view.document);
				if (!state.narrow || state.R !== "open") return reset();
				if (!inGuaranteedCloseStrip(view.document, event.target ?? touch.target, touch.clientX)) return reset();
				tracking = true;
				startX = touch.clientX;
				startY = touch.clientY;
				startTarget = event.target ?? touch.target ?? null;
			};
			const onMove = (event) => {
				if (!tracking || decided) return;
				const touch = event.touches?.[0];
				if (touch == null) return reset();
				const verdict = classifyTouch({ dx: touch.clientX - startX, dy: touch.clientY - startY });
				if (verdict.kind === "pending") return;
				decided = true;
				if (verdict.kind !== "swipe" || verdict.direction !== "right") return reset();
				const action = panelSwipeAction(readPanelGestureState(ctx, view.document), {
					direction: "right",
					guaranteedStrip: true,
					startX,
					width: win.innerWidth,
					mode: "anywhere",
				});
				if (action != null && executePanelAction(ctx, view.document, action)) {
					panelSwipeConsumed = true;
					recordUserGesture(event);
				}
				reset();
			};
			const passive = { passive: true };
			const stops = [
				listen(win, "touchstart", onStart, passive),
				listen(win, "touchmove", onMove, passive),
				listen(win, "touchcancel", reset, passive),
				listen(win, "touchend", reset, passive),
			];
			return () => { for (const stop of stops) stop(); };
		}

		let gestureOverlayLatch = false;
		let panelSwipeConsumed = false;

		/** @param {object} view */
		function installGestureOverlayBlock(view) {
			const win = view.window;
			const capture = { capture: true, passive: true };
			const onDown = (event) => {
				panelSwipeConsumed = false;
				gestureOverlayLatch = gestureOverlayActive(view.document, event.target);
			};
			const clear = () => {
				gestureOverlayLatch = false;
				panelSwipeConsumed = false;
			};
			const stops = [
				listen(win, "pointerdown", onDown, capture),
				listen(win, "touchstart", onDown, capture),
				listen(win, "pointerup", clear, capture),
				listen(win, "touchend", clear, capture),
				listen(win, "touchcancel", clear, capture),
			];
			return () => {
				gestureOverlayLatch = false;
				for (const stop of stops) stop();
			};
		}

		/** @param {object | null | undefined} ctx @param {string} name */
		function serviceOf(ctx, name) {
			if (typeof ctx?.get !== "function") return undefined;
			try {
				return ctx.get(name);
			} catch {
				return undefined;
			}
		}

		/** @param {object | null | undefined} ctx */
		function sidebarRightOf(ctx) {
			const service = serviceOf(ctx, "sidebarRight");
			return service === undefined ? null : service;
		}

		/**
		 * Right panel and active tab for navigation place. `"none"` while the
		 * service is missing or no session is on screen.
		 *
		 * @param {object | null | undefined} ctx
		 */
		function readRightbarInPlace(ctx) {
			const service = sidebarRightOf(ctx);
			if (service == null) return { rightbar: "none", rightbarTab: null };
			let mounted;
			try {
				mounted = service.mounted?.getSnapshot?.();
			} catch {
				return { rightbar: "none", rightbarTab: null };
			}
			if (mounted === undefined) return { rightbar: "none", rightbarTab: null };
			let expanded = false;
			try {
				expanded = service.isExpanded() === true;
			} catch {
				return { rightbar: "none", rightbarTab: null };
			}
			const rightbar = expanded ? "open" : "shut";
			let rightbarTab = null;
			if (expanded) {
				try {
					const tab = service.active?.();
					if (tab != null && typeof tab === "object" && tab.id != null) {
						rightbarTab = { id: tab.id, kind: tab.kind ?? null };
					}
				} catch {
					// The face threw. The panel state is still known.
				}
			}
			return { rightbar, rightbarTab };
		}

		/** @param {object | null | undefined} ctx @param {object | null | undefined} doc */
		function readPanelGestureState(ctx, doc) {
			const narrow = isNarrowDrawer(doc);
			const shut = sidebarShut(doc);
			const L = shut === true ? "shut" : shut === false ? "open" : "unknown";
			const session = readMainSession(ctx) != null;
			let R = "none";
			if (session && sidebarRightOf(ctx) != null) {
				const expanded = readRightbarInPlace(ctx).rightbar;
				R = expanded === "open" ? "open" : expanded === "shut" ? "shut" : "none";
			}
			return { narrow, L, R, session };
		}

		/**
		 * Table §3.1 without edge strips or overlay vetoes.
		 *
		 * @param {boolean} narrow
		 * @param {"open" | "shut" | "unknown"} L
		 * @param {"open" | "shut" | "none"} R
		 * @param {boolean} session
		 * @param {"left" | "right"} direction
		 * @returns {"openL" | "closeL" | "openR" | "closeR" | null}
		 */
		function corePanelAction(narrow, L, R, session, direction) {
			const Lopen = L === "open";
			const Lshut = L === "shut";
			const Ropen = R === "open";
			const Rshut = R === "shut";
			if (Lopen && Ropen) {
				if (direction === "left") return "closeL";
				if (direction === "right") return narrow ? null : "closeR";
				return null;
			}
			if (Ropen && Lshut) {
				if (direction === "right") return "closeR";
				return null;
			}
			if (!narrow && session && (Rshut || R === "none")) {
				if (direction === "left") return "openR";
				if (direction === "right" && Lshut) return "openL";
				return null;
			}
			if (!narrow && Ropen) {
				if (direction === "right") return "closeR";
				if (direction === "left" && Lopen) return "closeL";
				return null;
			}
			if (Lopen && !Ropen) {
				if (direction === "left") return "closeL";
				return null;
			}
			if (narrow && !session) {
				if (direction === "right" && Lshut) return "openL";
				return null;
			}
			if (session && Lshut && (Rshut || R === "none")) {
				if (direction === "left" && Rshut) return "openR";
				if (direction === "right") return "openL";
				return null;
			}
			if (!narrow && Lshut && direction === "right") return "openL";
			return null;
		}

		/** @param {Document | object | null | undefined} doc @param {object | null | undefined} target @param {number} clientX */
		function inGuaranteedCloseStrip(doc, target, clientX) {
			if (doc == null || typeof doc.querySelector !== "function") return false;
			const session = doc.querySelector("[data-sidebar-right-session]");
			if (session == null) return false;
			for (let node = target; node != null; node = parentOf(node)) {
				if (node === session) break;
				if (typeof node.getAttribute === "function" && node.getAttribute("data-dockkit-strip") != null) return false;
			}
			let inset = 0;
			if (typeof session.getBoundingClientRect === "function") {
				inset = Number(session.getBoundingClientRect().left ?? 0);
			} else if (typeof session.layoutLeft === "number") {
				inset = session.layoutLeft;
			}
			const x = Number(clientX);
			return x >= inset && x < inset + RIGHT_PANEL_EDGE_PX;
		}

		/** @param {object | null | undefined} node */
		function isNestedGestureOverlay(node) {
			for (let current = parentOf(node); current != null; current = parentOf(current)) {
				if (isGestureOverlayNode(current)) return true;
			}
			return false;
		}

		/** Top-level overlays only (§5.1 О5 — not nested under another overlay). */
		function topLevelGestureOverlays(doc) {
			if (doc == null || typeof doc.querySelectorAll !== "function") return [];
			const found = [];
			for (const node of doc.querySelectorAll(OVERLAY_SELECTOR)) {
				if (node?.isConnected === false) continue;
				if (!isGestureOverlayNode(node)) continue;
				if (isNestedGestureOverlay(node)) continue;
				found.push(node);
			}
			return found;
		}

		/** @param {Document | object | null | undefined} doc */
		function countGestureOverlays(doc) {
			return topLevelGestureOverlays(doc).length;
		}

		/**
		 * Edge constraints from §3.3 applied after {@link corePanelAction}.
		 *
		 * @param {"openL" | "closeL" | "openR" | "closeR" | null} action
		 * @param {object} state
		 * @param {object} edge
		 */
		function constrainEdgePanelAction(action, state, edge) {
			const { narrow, L, R, session } = state;
			const { direction, fromLeftEdge, fromRightEdge, fromMiddle, edgeSwipeOff, facts, startX, width } = edge;
			if (L === "open" && R === "open" && direction === "left" && fromMiddle && !narrow) {
				return "closeL";
			}
			if (action == null) {
				if (L === "shut" && direction === "right" && fromLeftEdge && edgeSwipeOff !== true) return "openL";
				if (session && (R === "shut" || R === "none") && direction === "left" && fromRightEdge
					&& !leaveToSystemForward(facts, startX, width)) return "openR";
				if (R === "open" && direction === "right") return "closeR";
				if (L === "open" && direction === "left") return "closeL";
				return null;
			}
			if (action === "openL" && !(L === "shut" && direction === "right" && fromLeftEdge && edgeSwipeOff !== true)) {
				if (session && (R === "shut" || R === "none") && direction === "left" && fromRightEdge
					&& !leaveToSystemForward(facts, startX, width)) return "openR";
				return null;
			}
			if (action === "openR" && !(session && direction === "left" && fromRightEdge && !leaveToSystemForward(facts, startX, width))) {
				return null;
			}
			if (action === "closeR" && R === "open" && direction === "right") return "closeR";
			if (action === "closeL" && direction === "left") return "closeL";
			if (action === "closeR" && direction !== "right") return null;
			return action;
		}

		/** @param {"openL" | "closeL" | "openR" | "closeR" | null} action @param {object} state @param {object} input */
		function constrainAnywherePanelAction(action, state, input) {
			const { direction, fromRightEdge, facts, startX, width, fromEdge, edgeSwipeOff } = input;
			if (leaveToSystemForward(facts, startX, width)) return null;
			if (fromEdge === true && direction === "right" && edgeSwipeOff === true) return null;
			if (direction === "right" && fromRightEdge && leaveToSystemForward(facts, startX, width)) return null;
			return action;
		}

		/**
		 * Which panel a horizontal gesture should move. `null` means the swipe
		 * is ignored.
		 *
		 * @param {object} state - {@link readPanelGestureState}.
		 * @param {object} input
		 * @returns {"openL" | "closeL" | "openR" | "closeR" | null}
		 */
		function panelSwipeAction(state, input) {
			const direction = input?.direction;
			if (direction !== "left" && direction !== "right") return null;
			const startX = Number(input?.startX ?? 0);
			const width = Number(input?.width ?? 0);
			const mode = String(input?.mode ?? "anywhere");
			const facts = input?.envFacts;
			const fromLeftEdge = facts != null ? fromAppLeftDrawerEdge(facts, startX) : startX <= DRAWER_EDGE_PX;
			const fromRightEdge = fromAppRightPanelEdge(facts, startX, width);
			const fromMiddle = !fromLeftEdge && !fromRightEdge;
			if (input?.guaranteedStrip === true) {
				if (state.narrow && state.R === "open" && direction === "right") return "closeR";
				return null;
			}
			let action = corePanelAction(state.narrow, state.L, state.R, state.session, direction);
			if (mode === "edge") {
				action = constrainEdgePanelAction(action, state, {
					direction,
					fromLeftEdge,
					fromRightEdge,
					fromMiddle,
					edgeSwipeOff: input?.edgeSwipeOff === true,
					facts: input?.envFacts,
					startX,
					width,
				});
			} else {
				action = constrainAnywherePanelAction(action, state, {
					direction,
					fromRightEdge,
					fromLeftEdge,
					facts: input?.envFacts,
					startX,
					width,
					fromEdge: input?.fromEdge === true,
					edgeSwipeOff: input?.edgeSwipeOff === true,
				});
			}
			// Opening the session panel is its own switch. Closing one, and
			// opening the chat list, do not consult it.
			if (action === "openR" && input?.rightPanelSwipe === false) return null;
			return action;
		}

		/** @param {object | null | undefined} ctx */
		function toggleRightExpanded(ctx) {
			const service = sidebarRightOf(ctx);
			if (service == null || typeof service.toggleExpanded !== "function") return false;
			try {
				service.toggleExpanded();
				return true;
			} catch {
				return false;
			}
		}

		/**
		 * @param {object} ctx
		 * @param {Document | object} doc
		 * @param {"openL" | "closeL" | "openR" | "closeR" | null} action
		 */
		function executePanelAction(ctx, doc, action) {
			if (action == null) return false;
			if (action === "openL" || action === "closeL") {
				const shut = sidebarShut(doc);
				if (action === "openL" && shut !== true) return false;
				if (action === "closeL" && shut !== false) return false;
				return toggleSidebar(ctx);
			}
			if (action === "openR" || action === "closeR") {
				const rb = readRightbarInPlace(ctx);
				if (action === "openR" && rb.rightbar !== "shut") return false;
				if (action === "closeR" && rb.rightbar !== "open") return false;
				return toggleRightExpanded(ctx);
			}
			return false;
		}

		/** @param {object | null | undefined} left @param {object | null | undefined} right */
		function sameRightbarTab(left, right) {
			if (left == null && right == null) return true;
			if (left == null || right == null) return false;
			return left.id === right.id && left.kind === right.kind;
		}

		/**
		 * The session the main view is showing, from the sessions list.
		 * `retainedBy.mainView` is the shell's own mark for that view. No mark
		 * is the start screen, before a chat is open.
		 *
		 * @param {object | null | undefined} ctx
		 * @returns {string | null}
		 */
		function readMainSession(ctx) {
			const byId = serviceOf(ctx, "sessions")?.list?.getSnapshot?.()?.byId;
			if (byId == null || typeof byId !== "object") return null;
			for (const row of Object.values(byId)) {
				if ((row?.retainedBy?.mainView ?? 0) > 0 && row.id != null && row.id !== "") return String(row.id);
			}
			return null;
		}

		/**
		 * The global panel, or null for the conversation.
		 *
		 * `layout.panelInfo` is the shell's own value. Without it, MainPanel
		 * sets `data-global-panel` only while a panel other than the
		 * conversation is open; an empty attribute still means one is open.
		 *
		 * @param {object | null | undefined} ctx
		 * @param {Document | object | null | undefined} doc
		 * @returns {string | null}
		 */
		function readPanelId(ctx, doc) {
			const snap = serviceOf(ctx, "layout")?.panelInfo?.getSnapshot?.();
			if (snap != null && typeof snap === "object" && Object.prototype.hasOwnProperty.call(snap, "activePanelId")) {
				return snap.activePanelId == null || snap.activePanelId === "" ? null : String(snap.activePanelId);
			}
			if (typeof doc?.querySelector !== "function") return null;
			const node = doc.querySelector("[data-global-panel]");
			if (node == null) return null;
			if (typeof node.getAttribute === "function") {
				const value = node.getAttribute("data-global-panel");
				if (typeof value === "string" && value !== "") return value;
			}
			return "open";
		}

		/**
		 * @param {Document | object | null | undefined} doc
		 * @returns {"open" | "shut" | "unknown"}
		 */
		function readPanelOpen(doc) {
			const shut = sidebarShut(doc);
			if (shut === true) return "shut";
			if (shut === false) return "open";
			return "unknown";
		}

		/**
		 * The open Settings section, skipping `plugins`, or null when Settings
		 * is closed. A count mismatch records `""`: Back then has nothing to click.
		 *
		 * @param {object | null | undefined} ctx
		 * @param {Document | object | null | undefined} doc
		 * @returns {string | null}
		 */
		function readSettingsId(ctx, doc) {
			if (settingsRoot(doc) == null) return null;
			const buttons = collectSettingsButtons(doc);
			const rows = settingsSectionRows(ctx);
			const walk = settingsWalk(buttons, rows);
			if (walk == null) return "";
			const index = walk.findIndex((button) => buttonCurrent(button));
			if (index < 0) return "";
			if (rows == null) return String(index);
			const ids = [];
			for (const row of rows) {
				if (row?.id === PLUGINS_SECTION_ID) continue;
				ids.push(row.id);
			}
			return ids[index] ?? "";
		}

		/** @param {object | null | undefined} ctx @param {object | null | undefined} view */
		function readNavigationPlace(ctx, view) {
			const doc = view?.document;
			return {
				panel: readPanelOpen(doc),
				session: readMainSession(ctx),
				panelId: readPanelId(ctx, doc),
				settings: readSettingsId(ctx, doc),
				...readRightbarInPlace(ctx),
			};
		}

		/** @param {object | null | undefined} left @param {object | null | undefined} right */
		function sameNavigationPlace(left, right) {
			if (left == null || right == null) return false;
			return left.panel === right.panel
				&& left.session === right.session
				&& left.panelId === right.panelId
				&& left.settings === right.settings
				&& left.rightbar === right.rightbar
				&& sameRightbarTab(left.rightbarTab, right.rightbarTab);
		}

		/** @param {object | null | undefined} ctx @param {object | null | undefined} target */
		function applyRightbarPlace(ctx, target) {
			if (target == null) return;
			const service = sidebarRightOf(ctx);
			if (service == null) return;
			let expanded = false;
			try {
				expanded = service.isExpanded() === true;
			} catch {
				return;
			}
			const wantOpen = target.rightbar === "open";
			if (wantOpen !== expanded && typeof service.toggleExpanded === "function") {
				try {
					service.toggleExpanded();
				} catch {
					// The shell refused. The rest of the step still applies.
				}
			}
			const tab = target.rightbarTab;
			if (wantOpen && tab != null) {
				try {
					if (typeof service.focus === "function" && tab.id != null) service.focus(tab.id);
					if (typeof service.openTab === "function" && tab.kind === "guide") {
						service.openTab("guide");
					}
				} catch {
					// Unknown tab id.
				}
			}
		}

		let onUserGesture = null;

		/**
		 * A gesture that has already fired is the user action. The wheel
		 * sample is not a click, and the click a section swipe synthesises
		 * is not trusted, so {@link installBackInApp} records from the
		 * original wheel or touch. No listener is installed until Back itself is.
		 *
		 * @param {object | null | undefined} event
		 */
		function recordUserGesture(event) {
			const fn = onUserGesture;
			if (typeof fn === "function") fn(event);
		}

		const BACK_GUARD = "dshMobileAccessBack";
		const CHAT_ROW = '[data-row-key^="session:"]';
		const DRAWER_SCROLL = "[data-sidebar-scrollport], [data-sidebar-list-area]";

		function pluginDetailBack(doc) {
			for (const sel of ["[data-plugin-row-detail]", "[data-plugin-item-detail]", "[data-plugin-detail]"]) {
				const bar = doc?.querySelector?.(sel)?.querySelector?.("[data-window-drag]");
				if (bar != null && bar.querySelector?.("[data-plugin-header-part]") == null) {
					const button = bar.querySelector?.("button");
					if (typeof button?.click === "function" && button.disabled !== true) return button;
				}
			}
			return null;
		}

		function backOverlay(doc) {
			const overlays = Array.from(doc?.querySelectorAll?.(OVERLAY_SELECTOR) ?? [])
				.filter(node => isGestureOverlayNode(node) && node.hidden !== true
					&& node.getAttribute?.("aria-hidden") !== "true");
			// The shell appends new portal layers after the surfaces they cover.
			return overlays.at(-1);
		}

		function dismissBackOverlay(doc, overlay) {
			const target = overlay.getAttribute?.("data-trigger-menu") != null
				? doc.querySelector?.('[data-composer-card] [contenteditable="true"]') ?? doc.activeElement ?? overlay
				: overlay.contains?.(doc.activeElement) ? doc.activeElement : overlay;
			const Key = doc.defaultView?.KeyboardEvent ?? globalThis.KeyboardEvent;
			const event = typeof Key === "function"
				? new Key("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })
				: { type: "keydown", key: "Escape", bubbles: true, isTrusted: false };
			// One dispatch only. A second Escape can dismiss the underlying dialog.
			(target.dispatchEvent ? target : doc).dispatchEvent?.(event);
		}

		/**
		 * One guard while there is an in-app Back action. Reuse it with
		 * forward traversal after consuming one action, not pushState inside
		 * popstate (Chromium can skip such entries). Never manufacture a new
		 * session or store a chronological history of session switches.
		 *
		 * Android delivers the system Back to a CloseWatcher before it ever
		 * looks at history, and then closes the app when history has nowhere
		 * to go. An open chat drawer is that watcher: the press closes the
		 * drawer and leaves the app up. History is only the fallback where
		 * CloseWatcher does not exist.
		 */
		function installBackInApp(ctx, view) {
			const env = detectEnv(readEnvFacts(view));
			if (env === "electron" || env === "tab-wide") return () => {};
			const { history, window: win, document: doc } = view;
			const href = () => view.location?.href ?? "";
			const pageUrl = (value) => {
				try {
					const url = new URL(value);
					const parts = (url.hash === "#" ? "" : url.hash.slice(1)).split("&").filter((part) => part !== "" && part !== "dsh-ma-back");
					url.hash = parts.length === 0 ? "" : parts.join("&");
					return url.href;
				} catch {
					return value;
				}
			};
			const backGuardHref = (value) => {
				try {
					const url = new URL(pageUrl(value));
					const parts = url.hash === "" || url.hash === "#" ? [] : url.hash.slice(1).split("&").filter((part) => part !== "");
					if (!parts.includes("dsh-ma-back")) parts.push("dsh-ma-back");
					url.hash = parts.join("&");
					return url.href;
				} catch {
					return value;
				}
			};
			const noteInteraction = (event) => {
				if (event?.isTrusted !== true || disposed) return;
				interacted = true;
				soon();
				queueMicrotask(() => { if (!disposed) syncDrawerWatcher(); });
			};
			const here = () => history?.state?.[BACK_GUARD] === 1;
			let armed = here();
			let interacted = view.navigator?.userActivation?.hasBeenActive !== false;
			let baseUrl = href();
			let restoring = false;
			let retiring = false;
			let disposed = false;
			let timer;
			let scrollTimer;
			let origin = null;
			let candidate = null;
			let panelOrder = [];
			let drawerWatcher = null;
			let drawerHold = false;
			const drawerSides = () => ({
				left: isNarrowDrawer(doc) && readPanelOpen(doc) === "open",
				right: isNarrowDrawer(doc) && readRightbarInPlace(ctx).rightbar === "open",
			});
			const dropDrawerWatcher = () => {
				const watcher = drawerWatcher;
				drawerWatcher = null;
				if (watcher == null) return;
				try { watcher.destroy(); } catch { /* Already closed by the press. */ }
			};
			const syncDrawerWatcher = () => {
				const { left, right } = drawerSides();
				if (!left && !right) {
					drawerHold = false;
					dropDrawerWatcher();
					return;
				}
				if (drawerHold || drawerWatcher != null || typeof win.CloseWatcher !== "function") return;
				let watcher;
				try { watcher = new win.CloseWatcher(); }
				catch { return; }
				drawerWatcher = watcher;
				const onClose = () => {
					if (drawerWatcher !== watcher) return;
					drawerWatcher = null;
					drawerHold = true;
					try {
						const sides = drawerSides();
						if (sides.right) toggleRightExpanded(ctx);
						if (sides.left) toggleSidebar(ctx);
					} catch { /* The shell owns and may reject dismissal. */ }
					soon();
				};
				if (typeof watcher.addEventListener === "function") watcher.addEventListener("close", onClose);
				else watcher.onclose = onClose;
			};
			const action = () => {
				const overlay = backOverlay(doc);
				if (overlay != null) return () => dismissBackOverlay(doc, overlay);
				const pageBack = settingsPageBack(doc);
				if (pageBack != null) return () => pageBack.click();
				if (settingsRoot(doc) != null) return () => closeSettings(doc);
				const panelId = readPanelId(ctx, doc);

				const { left, right } = drawerSides();
				panelOrder = panelOrder.filter(side => side === "left" ? left : right);
				if (left && !panelOrder.includes("left")) panelOrder.push("left");
				if (right && !panelOrder.includes("right")) panelOrder.push("right");
				if (left || right) {
					if (drawerWatcher != null) return null;
					if (panelOrder.at(-1) === "right") return () => toggleRightExpanded(ctx);
					if (panelOrder.at(-1) === "left") return () => toggleSidebar(ctx);
				}
				const nested = panelId != null ? pluginDetailBack(doc) : null;
				if (nested != null) return () => nested.click();
				const layout = serviceOf(ctx, "layout");
				if (panelId != null && typeof layout?.selectPanel === "function") return () => layout.selectPanel(null);
				if (origin != null && readMainSession(ctx) != null && isNarrowDrawer(doc)) return () => {
					const { offset } = origin;
					origin = null;
					if (!toggleSidebar(ctx)) return;
					clearTimeout(scrollTimer);
					const putBack = (tries) => {
						if (disposed || readPanelOpen(doc) !== "open") {
							if (!disposed && tries > 0) scrollTimer = setTimeout(() => putBack(tries - 1), 32);
							return;
						}
						const list = doc.querySelector?.(DRAWER_SCROLL);
						if (list != null && offset != null) list.scrollTop = offset;
					};
					scrollTimer = setTimeout(() => putBack(6), 32);
				};
				return null;
			};
			const refresh = () => {
				if (disposed || restoring || retiring) return;
				syncDrawerWatcher();
				const session = readMainSession(ctx);
				if (session == null) origin = null;
				if (candidate != null) {
					if (Date.now() > candidate.until) candidate = null;
					else if (session !== candidate.before && session === candidate.target) {
						origin = { offset: candidate.offset };
						candidate = null;
					}
				}
				if (view.navigator?.userActivation?.hasBeenActive === true) interacted = true;
				const next = action();
				if (here()) {
					armed = true;
					const drawers = drawerSides();
					if (next == null && !drawers.left && !drawers.right && typeof history?.back === "function") {
						// A button can close the last layer without a popstate. Drop
						// the extra entry now rather than spend the next system Back.
						retiring = true;
						try {
							history.back();
							if (!here()) { armed = false; retiring = false; }
						} catch { retiring = false; }
					}
					return;
				}
				if (!interacted || next == null) return;
				try {
					const state = history?.state;
					baseUrl = pageUrl(href());
					history?.pushState?.({ ...(state && typeof state === "object" ? state : {}), [BACK_GUARD]: 1 }, "", backGuardHref(baseUrl));
					armed = here();
				} catch { /* Leave browser Back alone if History is unavailable. */ }
			};
			const soon = () => {
				clearTimeout(timer);
				timer = setTimeout(refresh, 0);
			};
			const onUser = (event) => {
				if (event?.isTrusted !== true) return;
				interacted = true;
				const row = event.target?.closest?.(CHAT_ROW);
				if (row != null && isNarrowDrawer(doc) && readPanelOpen(doc) === "open") {
					const target = row.getAttribute?.("data-row-key")?.slice("session:".length);
					const before = readMainSession(ctx);
					candidate = target != null && target !== before
						? { target, before, offset: doc.querySelector?.(DRAWER_SCROLL)?.scrollTop, until: Date.now() + 1400 }
						: null;
				}
				soon();
				queueMicrotask(() => { if (!disposed) syncDrawerWatcher(); });
			};
			const onPop = () => {
				if (disposed) return;
				if (here()) { armed = true; restoring = false; soon(); return; }
				if (retiring) { armed = false; retiring = false; soon(); return; }
				if (!armed || pageUrl(href()) !== pageUrl(baseUrl)) { armed = false; restoring = false; return; }
				armed = false;
				const step = action();
				if (step == null) {
					// The panel was closed by a button, leaving a redundant guard.
					// Let this same Back continue to the browser's real previous entry.
					history?.back?.();
					return;
				}
				try { step(); } catch { /* The shell owns and may reject dismissal. */ }
				// If there is no remaining action, the real previous entry is
				// now the next hardware Back. For asynchronous UI closes, refresh
				// can retire the guard after the render instead.
				if (action() != null && typeof history?.forward === "function") {
					restoring = true;
					try {
						history.forward();
						if (here()) { armed = true; restoring = false; }
					} catch { restoring = false; }
				}
			};
			const stops = [
				listen(win, "popstate", onPop),
				listen(win, "click", onUser, true),
				listen(win, "pointerup", noteInteraction, true),
				listen(win, "touchend", noteInteraction, true),
			];
			for (const source of [serviceOf(ctx, "sessions")?.list, serviceOf(ctx, "layout")?.panelInfo]) {
				try {
					const stop = source?.subscribe?.(soon);
					if (typeof stop === "function") stops.push(stop);
				} catch { /* The trusted click is also a fallback. */ }
			}
			// Changes from a remote update or a portalled menu need not emit a
			// layout store event. Watch attributes/children, but only schedule a
			// read once per task, and never write DOM from this observer.
			const Observer = win?.MutationObserver;
			if (typeof Observer === "function" && doc?.body != null) {
				const observer = new Observer(soon);
				observer.observe(doc.body, { childList: true, subtree: true, attributes: true,
					attributeFilter: ["data-sidebar-collapsed", "data-global-panel", "aria-hidden", "aria-modal"] });
				stops.push(() => observer.disconnect());
			}
			onUserGesture = onUser;
			refresh();
			return () => {
				disposed = true;
				if (onUserGesture === onUser) onUserGesture = null;
				clearTimeout(timer);
				clearTimeout(scrollTimer);
				for (const stop of stops) stop();
				dropDrawerWatcher();
				if (here()) history?.back?.();
			};
		}

		/**
		 * The point a touch or pointer event is reporting.
		 *
		 * @param {object | null | undefined} event
		 * @returns {{ x: number, y: number } | null}
		 */
		function touchPoint(event) {
			const touch = event?.changedTouches?.[0] ?? event?.touches?.[0];
			if (touch != null && typeof touch.clientX === "number" && typeof touch.clientY === "number") {
				return { x: touch.clientX, y: touch.clientY };
			}
			if (typeof event?.clientX === "number" && typeof event?.clientY === "number") {
				return { x: event.clientX, y: event.clientY };
			}
			return null;
		}

		/**
		 * Top toasts the shell portals onto the body. The marker is the inline
		 * hold variable the toast component sets; the hashed class is not stable.
		 *
		 * @param {Document | object | null | undefined} doc
		 */
		function toastNodes(doc) {
			if (doc == null || typeof doc.querySelectorAll !== "function") return [];
			const found = [];
			for (const node of doc.querySelectorAll('[role="alert"]')) {
				const hold = node?.style?.getPropertyValue?.("--dsh-toast-hold");
				if (typeof hold === "string" && hold !== "") found.push(node);
			}
			return found;
		}

		/**
		 * @param {object | null | undefined} node
		 * @param {number} x
		 * @param {number} y
		 */
		function pointInNode(node, x, y) {
			if (typeof node?.getBoundingClientRect !== "function") return false;
			const rect = node.getBoundingClientRect();
			return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
		}

		/**
		 * Call the toast component's own `onDone`, which clears it. A node
		 * without that fiber is removed, so a swipe still dismisses it.
		 *
		 * @param {object | null | undefined} node
		 */
		function dismissToast(node) {
			if (node == null || typeof node !== "object") return;
			const keys = Object.keys(node);
			for (const key of keys) {
				if (!key.startsWith("__reactFiber$") && !key.startsWith("__reactInternalInstance$")) continue;
				let fiber = node[key];
				for (let i = 0; fiber != null && i < 15; i += 1) {
					const onDone = fiber.memoizedProps?.onDone ?? fiber.pendingProps?.onDone;
					if (typeof onDone === "function") {
						try {
							onDone();
						} catch {
							// The component refused. Removing the node is the fallback.
						}
						return;
					}
					fiber = fiber.return;
				}
			}
			if (typeof node.onDone === "function") {
				try {
					node.onDone();
				} catch {
					// Fall through to removing the node.
				}
				return;
			}
			if (typeof node.remove === "function") node.remove();
		}

		/**
		 * Swipe a top toast left or right to dismiss it. The shell draws the
		 * banner with `pointer-events: none`, so the gesture is decided from the
		 * touch coordinates, not from a hit on the banner itself. A press that
		 * starts on one of its action buttons is left to that button.
		 *
		 * @param {object} view
		 */
		function installToastSwipe(view) {
			const win = view?.window;
			const doc = view?.document;
			if (win == null) return () => {};
			const DISMISS_PX = 48;
			/** @type {{ x: number, y: number, toast: object, dx: number, active: boolean } | null} */
			let tracking = null;
			const slide = (node, dx, animate) => {
				if (node?.style == null || typeof node.style.setProperty !== "function") return;
				node.style.setProperty("transition", animate ? "translate 160ms ease, opacity 160ms ease" : "none");
				node.style.setProperty("translate", `${dx}px 0`);
				if (animate && Math.abs(dx) >= DISMISS_PX) node.style.setProperty("opacity", "0");
				else node.style.removeProperty?.("opacity");
			};
			const hit = (x, y, target) => {
				const toasts = toastNodes(doc);
				if (target != null && typeof target.closest === "function") {
					const button = target.closest("button");
					if (button != null) {
						for (const toast of toasts) {
							if (typeof toast.contains === "function" && toast.contains(button)) return null;
						}
					}
				}
				for (const toast of toasts) {
					if (pointInNode(toast, x, y)) return toast;
				}
				return null;
			};
			const onStart = (event) => {
				if (event?.isTrusted === false) return;
				const point = touchPoint(event);
				if (point == null) return;
				const toast = hit(point.x, point.y, event.target);
				tracking = toast == null ? null : { x: point.x, y: point.y, toast, dx: 0, active: false };
			};
			const onMove = (event) => {
				if (tracking == null) return;
				const point = touchPoint(event);
				if (point == null) return;
				const dx = point.x - tracking.x;
				const dy = point.y - tracking.y;
				if (!tracking.active) {
					if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
					if (Math.abs(dy) >= Math.abs(dx)) {
						tracking = null;
						return;
					}
					tracking.active = true;
				}
				tracking.dx = dx;
				slide(tracking.toast, dx, false);
				if (typeof event.preventDefault === "function") event.preventDefault();
			};
			const finish = () => {
				if (tracking == null) return;
				const current = tracking;
				tracking = null;
				if (!current.active) return;
				if (Math.abs(current.dx) >= DISMISS_PX) {
					const width = Number(win.innerWidth) || 800;
					slide(current.toast, current.dx < 0 ? -width : width, true);
					setTimeout(() => dismissToast(current.toast), 160);
					return;
				}
				slide(current.toast, 0, true);
			};
			const cancel = () => {
				if (tracking?.active) slide(tracking.toast, 0, true);
				tracking = null;
			};
			const capture = { capture: true, passive: true };
			const move = { capture: true, passive: false };
			const stops = [
				listen(win, "touchstart", onStart, capture),
				listen(win, "touchmove", onMove, move),
				listen(win, "touchend", finish, capture),
				listen(win, "touchcancel", cancel, capture),
			];
			return () => {
				for (const stop of stops) stop();
			};
		}

		/**
		 * Install the gesture component and return a handle whose `update`
		 * swaps listeners when a flag changes and whose `stop` removes every
		 * one of them.
		 *
		 * `edgeSwipe` without `swipeAnywhere` delegates to {@link installDrawerSwipe},
		 * which is the gesture the phone already had, unchanged. With
		 * `swipeAnywhere` the wider gesture covers the rest of the screen. A
		 * right swipe in the left 28px strip opens the drawer only when
		 * `edgeSwipe` is also on; a left swipe there still closes it. The old
		 * listener is not added beside it — two toggles on one swipe would cancel.
		 * `rightPanelSwipe` gates only the open of the session panel on a left
		 * swipe. Off, that swipe does not open it, from the edge, the middle, or
		 * the trackpad.
		 *
		 * @param {object} ctx - browser plugin context.
		 * @param {object | undefined} flags - stored switches; omitted means all on.
		 * @param {object | undefined} host - a fake view for tests. The page omits it.
		 * @returns {{ update: (flags: object) => void, stop: () => void }}
		 */
		function installNavigationGestures(ctx, flags, host) {
			const view = resolveView(host);
			let current = normalizeGestureFlags(flags);
			let stops = [];
			const apply = () => {
				for (const stop of stops) stop();
				stops = [];
				setOverscroll(view, false);
				const panelGestures = current.edgeSwipe === true || current.swipeAnywhere === true || current.trackpadSwipe === true;
				if (panelGestures) {
					stops.push(installGestureOverlayBlock(view));
					stops.push(installGuaranteedCloseStrip(ctx, view));
				}
				const openRight = current.rightPanelSwipe === true;
				if (current.edgeSwipe === true && current.swipeAnywhere !== true) {
					stops.push(installPanelEdgeSwipe(ctx, view, openRight));
				} else if (current.swipeAnywhere === true) {
					stops.push(installMenuTouch(ctx, view, current.edgeSwipe === true, openRight));
				}
				if (current.trackpadSwipe === true) {
					stops.push(installMenuWheel(ctx, view, openRight));
					setOverscroll(view, true);
				}
				if (current.backInApp === true) stops.push(installBackInApp(ctx, view));
				if (current.settingsSwipe === true) stops.push(installSettingsGestures(ctx, view));
			};
			apply();
			const handle = {
				update(next) {
					const normalized = normalizeGestureFlags(next);
					if (sameGestureFlags(normalized, current)) return;
					current = normalized;
					apply();
				},
				stop() {
					for (const stop of stops) stop();
					stops = [];
					setOverscroll(view, false);
					if (gestureControls === handle) gestureControls = null;
				},
			};
			gestureControls = handle;
			return handle;
		}
		/* gestures:pure-end */

		/** A finished subagent turn is not the answer the user is waiting for. */
		function isSideTurn(row) {
			return row.origin === "subagent" || row.parentId !== undefined;
		}

		/**
		 * The opening words of the chat's newest answer, read from the `turnOutline`
		 * projection the list snapshot carries for every chat the Host keeps live.
		 * The Host already collapses whitespace and clips the preview to a rail card,
		 * so it only needs trimming here. A turn still running holds an empty
		 * response, which keeps the previous answer out of the notification.
		 */
		function answerPreview(list, sessionId) {
			const turns = list?.projectionsBySession?.[sessionId]?.values?.turnOutline;
			if (!Array.isArray(turns) || turns.length === 0) return "";
			const response = turns[turns.length - 1]?.response;
			return typeof response === "string" ? response.trim() : "";
		}

		/** How long a finished chat waits for its preview when the list frame wins the race. */
		const PREVIEW_GRACE_MS = 1500;

		/**
		 * Headless overlay entry: the session list carries the live `running` flag,
		 * so one true→false edge is exactly one finished answer.
		 *
		 * @param useSessions - the session list hook.
		 * @param openSession - opens the chat a banner names.
		 * @param t - translator bound to this namespace.
		 * @param isMuted - whether a chat's notifications are off right now; the Host
		 * reads the same list before it pushes, so both halves stay silent together.
		 * @param muteRevision - changes with the mute list, so an effect already
		 * holding a timer re-reads the mute state instead of waiting for the next list
		 * frame.
		 */
		function AnswerNotifier({ useSessions, openSession, t, isMuted, muteRevision }) {
			const list = useSessions((snapshot) => snapshot);
			const seen = React.useRef(new Map());
			// A notification held back for its preview, keyed by chat, with the timer
			// and the sender that will still announce it if the preview never lands.
			const pending = React.useRef(new Map());
			const latest = React.useRef(list);
			const muted = typeof isMuted === "function" ? isMuted : () => false;

			// A chat held for its preview keeps its timer across list frames (the
			// effect below re-runs on every one), and unmounting drops it.
			React.useEffect(() => () => {
				for (const entry of pending.current.values()) clearTimeout(entry.timer);
				pending.current.clear();
			}, []);

			React.useEffect(() => {
				latest.current = list;
				if (!notificationsEnabled()) {
					// Nothing held can be delivered once they are switched off.
					for (const entry of pending.current.values()) clearTimeout(entry.timer);
					pending.current.clear();
					return;
				}
				// The preview usually lands right after the finished flag; send the
				// held notification the moment it does instead of waiting out the timer.
				for (const [id, entry] of [...pending.current]) {
					const row = list?.byId?.[id];
					if (row === undefined || row.running === true) {
						// The chat is already answering the next question: announcing the
						// turn the user moved past would arrive with the wrong words.
						clearTimeout(entry.timer);
						pending.current.delete(id);
						continue;
					}
					// Muted while this chat was waiting for its preview: the answer is
					// still arriving, but it is exactly what the mute was meant to keep
					// quiet.
					if (muted(id)) {
						clearTimeout(entry.timer);
						pending.current.delete(id);
						continue;
					}
					const preview = answerPreview(list, id);
					if (preview === "") continue;
					clearTimeout(entry.timer);
					pending.current.delete(id);
					entry.send(preview);
				}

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

				if (finished.length === 0) return;
				for (const row of finished) {
					if (isSideTurn(row)) continue;
					// A muted chat is silent on this device too, not only on the phone:
					// the mute list is the same record the Host consults before pushing.
					if (muted(row.id)) continue;
					// A chat the user is actually looking at needs no announcement.
					const watching = document.visibilityState === "visible" && document.hasFocus() && (row.retainedBy?.mainView ?? 0) > 0;
					if (watching) continue;
					const title = typeof row.displayTitle === "string" && row.displayTitle !== "" ? row.displayTitle : t("notifyUntitled");
					// The chat name alone does not say what arrived; the opening words of
					// the answer do, and the fallback covers a turn with no text at all.
					const send = (preview) => {
						// One last read before the banner: the mute can be pressed in the
						// second between the finished flag and the preview landing.
						if (muted(row.id)) return;
						void showAnswerNotification({
							title,
							body: preview !== "" ? preview : t("notifyBody"),
							tag: `dsh-answer:${row.id}`,
							sessionId: row.id,
							onClick: () => openSession(row.id),
						}).then((verdict) => {
							// The Host holds its push for a moment precisely to hear this, so it is
							// sent only for a banner that really appeared: a device whose permission
							// was refused must not silence the phone that could have shown it.
							if (verdict === null) reportHandled(row.id);
						}, () => {});
					};
					const preview = answerPreview(list, row.id);
					if (preview !== "") {
						send(preview);
						continue;
					}
					const timer = setTimeout(() => {
						pending.current.delete(row.id);
						// The freshest list, not the one this timer was created from: a later
						// frame may have brought the preview the first one lacked.
						send(answerPreview(latest.current, row.id));
					}, PREVIEW_GRACE_MS);
					pending.current.set(row.id, { timer, send });
				}
			}, [list, openSession, t, muted, muteRevision]);

			return null;
		}

		/**
		 * The download link for one file, as a URL the browser can save from.
		 *
		 * This plugin streams the file from `api/mobile-access/file`. The shared
		 * `api/file` route is what shows images, and it refuses anything past the
		 * image byte limit (50 MiB) — a browser then reports the site as unavailable.
		 * Building the URL here rather than fetching the bytes means the browser
		 * streams the body into its own download manager. The route answers only the
		 * owner, the same browser session that loaded this page.
		 *
		 * The path rules match the route: `/` or a drive letter makes a path
		 * absolute, a network prefix and control characters are refused, and a base
		 * that is neither HTTP(S) nor the Desktop scheme has no route to answer.
		 *
		 * @param absolutePath - the previewed file's path, as the Host reported it.
		 * @returns the href, or undefined when this page cannot offer one.
		 */
		function downloadHref(absolutePath) {
			if (typeof absolutePath !== "string" || absolutePath === "") return undefined;
			const base = typeof document === "undefined" ? "" : document.baseURI;
			if (!/^https?:/u.test(base) && !base.startsWith("dsh-app://app/")) return undefined;
			if (!/^([/\\]|[A-Za-z]:[/\\])/u.test(absolutePath)) return undefined;
			if (/^[/\\]{2}/u.test(absolutePath)) return undefined;
			if (/[\u0000-\u001f\u007f]/u.test(absolutePath)) return undefined;
			try {
				return new URL(`api/mobile-access/file?path=${encodeURIComponent(absolutePath)}`, base).href;
			} catch {
				return undefined;
			}
		}

		/**
		 * The name a downloaded file should carry.
		 *
		 * Without one the browser would name the file after the last URL segment,
		 * which is the route (`file`) for every path alike.
		 *
		 * @param absolutePath - the previewed file's path.
		 * @returns the last segment, or an empty string when the path has none.
		 */
		function downloadName(absolutePath) {
			const parts = String(absolutePath).split(/[/\\]+/).filter((part) => part !== "");
			return parts.length === 0 ? "" : parts[parts.length - 1];
		}

		/**
		 * Save the file open in the right sidebar.
		 *
		 * The shipped cell in this header is the desktop "open in" control, which
		 * draws nothing at all on a remote page — so on a phone the header holds no
		 * action for the file being read. This is that action: one tap target, no
		 * hover, and a link rather than a button so the browser owns the download.
		 *
		 * @param props.absolutePath - the previewed file's path.
		 * @param props.t - translator bound to this namespace.
		 */
		function DocumentDownloadAction(props) {
			const href = downloadHref(props.absolutePath);
			if (href === undefined) return null;
			const name = downloadName(props.absolutePath);
			const label = props.t("fileDownload");
			return h("a", {
				className: "ma_download",
				href,
				// Empty when the path had no last segment, which leaves the browser its
				// own naming rather than saving a file called "undefined".
				download: name,
				title: name === "" ? label : `${label}: ${name}`,
				"aria-label": name === "" ? label : `${label}: ${name}`,
			},
			[
				h("svg", { key: "icon", width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", focusable: "false" }, [
					h("path", { key: "arrow", d: "M8 1.8v8.4m0 0L4.9 7.1M8 10.2l3.1-3.1", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" }),
					h("path", { key: "tray", d: "M2.8 11.4v1.1c0 .75.6 1.35 1.35 1.35h7.7c.75 0 1.35-.6 1.35-1.35v-1.1", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" }),
				]),
				h("span", { className: "ma_download_label", key: "label" }, label),
			]);
		}

		/**
		 * The session list hook only exists where the session plugin is composed.
		 *
		 * The mute subscription lives here rather than inside the notifier so the
		 * notifier itself stays a plain function of its props — the page's test drives
		 * it without a React runtime, and a mute pressed mid-turn has to reach an
		 * effect that may already be holding a preview timer.
		 */
		function AnswerNotifierSeat(props) {
			const muteRevision = useMuteRevision();
			return typeof props.useSessions === "function" ? h(AnswerNotifier, { ...props, muteRevision }) : null;
		}

		/**
		 * The mark beside a chat whose notifications are off.
		 *
		 * A trailing icon rather than a leading one: the leading cell is the row's
		 * state dot, and muting changes nothing about whether the chat is answering.
		 * The row renders nothing at all while the chat is audible, so a list with no
		 * mute looks exactly as it did.
		 *
		 * @param sessionId - the row's chat.
		 * @param t - translator bound to this namespace.
		 * @param isMuted - asks the mute list about one chat, through the Host list and
		 * the page's own workspace snapshot.
		 */
		function MutedChatMark({ sessionId, t, isMuted }) {
			useMuteRevision();
			if (typeof isMuted !== "function" || isMuted(sessionId) !== true) return null;
			const label = t("notifyMutedMark");
			return h("span", {
				className: "ma_muted_mark",
				title: label,
				"aria-label": label,
				role: "img",
			}, h(BellOffIcon));
		}

		/** Bell glyph: drawn twice because one action mutes and the other unmutes. */
		function BellIcon({ slashed }) {
			return h("svg", {
				width: 16,
				height: 16,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				focusable: "false",
			}, [
				h("path", {
					key: "body",
					d: "M8 2.1a3.7 3.7 0 0 1 3.7 3.7v2.5l1.3 2.1H2.9l1.3-2.1V5.8A3.7 3.7 0 0 1 8 2.1Z",
					stroke: "currentColor",
					strokeWidth: 1.2,
					strokeLinejoin: "round",
				}),
				h("path", {
					key: "clapper",
					d: "M6.5 12.6a1.6 1.6 0 0 0 3 0",
					stroke: "currentColor",
					strokeWidth: 1.2,
					strokeLinecap: "round",
				}),
				...(slashed === true ? [h("path", {
					key: "slash",
					d: "M2.6 2.6l10.8 10.8",
					stroke: "currentColor",
					strokeWidth: 1.2,
					strokeLinecap: "round",
				})] : []),
			]);
		}

		/** Bell with a slash: notifications are off for a chat or a workspace. */
		function BellOffIcon() {
			return h(BellIcon, { slashed: true });
		}

		/** Plain bell: the action offers to bring notifications back. */
		function BellOnIcon() {
			return h(BellIcon, {});
		}

		/**
		 * The chat and workspace menu rows that mute notifications.
		 *
		 * Structured contributions rather than legacy Slot rows: the menu places them
		 * with the shipped actions, keyboard-navigates and dismisses them the same
		 * way, and the actions follow the plugin's lifetime instead of a component
		 * tree.
		 *
		 * The muted state comes from the page's copy of the list, not from a Host
		 * round trip while the menu opens: an answer that arrived after the menu's
		 * short preparation budget would leave the row out of the menu entirely, and
		 * the copy is refreshed on load, on every return to the foreground, and after
		 * every press.
		 *
		 * @param ctx - browser plugin context.
		 * @param t - translator bound to this namespace.
		 */
		function registerNotificationMenus(ctx, t) {
			const menus = ctx.contextMenus;
			if (menus === undefined || typeof menus.register !== "function") return;
			const isMuted = (sessionId) => isMutedSession(sessionId, workspaceSnapshotOf(ctx));
			const change = async (action, kind, id, done) => {
				const answer = await postMute({ action, kind, id });
				if (answer.ok !== true) {
					throw new Error(typeof answer.message === "string" && answer.message !== "" ? answer.message : t("notifyMutedFailed"));
				}
				menus.notify(t(done), true);
			};
			ctx.effect(() => menus.register({
				id: "mobile-access.notifications",
				target: "session",
				// After the shipped row actions and before Copy id: muting concerns what
				// the chat tells you, so it belongs beside them, not beside Archive.
				order: 350,
				resolve: (target) => {
					const muted = isMuted(target.sessionId);
					return [{
						id: muted ? "unmute" : "mute",
						label: t(muted ? "notifyUnmuteMenu" : "notifyMuteMenu"),
						icon: { key: muted ? "mobile-access.bell" : "mobile-access.bell-off" },
						failureLabel: t("notifyMutedFailed"),
						run: () => change(
							muted ? "unmute" : "mute",
							"session",
							target.sessionId,
							muted ? "notifyUnmuteChatDone" : "notifyMuteChatDone",
						),
					}];
				},
			}), "mobile-access: chat notification menu");
			ctx.effect(() => menus.register({
				id: "mobile-access.notifications",
				target: "workspace",
				// Between Reveal and Delete: the sound of a whole workspace is a property
				// of the row, like where it lives, and deleting stays last.
				order: 250,
				resolve: (target) => {
					const muted = muteFacts !== null && muteFacts.workspaces.includes(target.workspaceId);
					return [{
						id: muted ? "unmute" : "mute",
						label: t(muted ? "notifyUnmuteMenu" : "notifyMuteMenu"),
						icon: { key: muted ? "mobile-access.bell" : "mobile-access.bell-off" },
						failureLabel: t("notifyMutedFailed"),
						run: () => change(
							muted ? "unmute" : "mute",
							"workspace",
							target.workspaceId,
							muted ? "notifyUnmuteWorkspaceDone" : "notifyMuteWorkspaceDone",
						),
					}];
				},
			}), "mobile-access: workspace notification menu");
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

		/**
		 * The Telegram bot token: one masked field, a save that verifies it, and a
		 * disconnect.
		 *
		 * The token is written here and never read back, so the field always starts
		 * empty; its hint says what is stored without showing it. Saving is the only
		 * path that stores anything, and the Host answers a save only after Telegram
		 * confirmed the token, so a typo cannot end up as a saved bot that never
		 * responds.
		 *
		 * @param props.t - translator bound to this namespace.
		 * @param props.telegram - the `telegram` block from the status route.
		 * @param props.onSaved - asks the page to re-read the status route.
		 */
		function TelegramCard({ t, telegram, onSaved }) {
			const [token, setToken] = React.useState("");
			const [phase, setPhase] = React.useState("idle");
			const [notice, setNotice] = React.useState(null);
			const alive = React.useRef(true);

			// The allowlist is edited as text and saved as text: the route parses it,
			// so a line that is not an id is refused there rather than silently
			// dropped here. `null` means "not edited yet", which is when the field
			// shows what the Host reports.
			const storedUsers = Array.isArray(telegram?.users?.users) ? telegram.users.users.join("\n") : "";
			const [usersDraft, setUsersDraft] = React.useState(null);
			const [usersPhase, setUsersPhase] = React.useState("idle");
			const [usersNotice, setUsersNotice] = React.useState(null);
			// What Telegram itself says about the webhook, learned only from Check. A
			// webhook held by another machine looks exactly like a token that does not
			// work, and that read is the only place the difference is visible.
			const [probe, setProbe] = React.useState(null);

			React.useEffect(() => { setUsersDraft(null); }, [storedUsers]);
			// A probe describes the token it was run against, so a new one invalidates it.
			React.useEffect(() => { setProbe(null); }, [telegram?.configured, telegram?.masked]);
			React.useEffect(() => () => { alive.current = false; }, []);

			// A masked preview exists only for a value this machine stores; an
			// environment layer reports presence without one, so the wording differs.
			const tokenHint = () => {
				if (!telegram || telegram.configured !== true) return t("telegramTokenMissing");
				const masked = typeof telegram.masked === "string" && telegram.masked !== "" ? telegram.masked : "";
				if (masked === "") return t("telegramTokenFromEnv");
				return `${t("telegramTokenStored")}${masked}`;
			};

			const writable = !telegram || telegram.writable !== false;
			const busy = phase !== "idle";
			const configured = telegram?.configured === true;

			const settle = (answer, okText) => {
				if (!alive.current) return;
				const message = typeof answer.message === "string" ? answer.message : "";
				const detail = typeof answer.detail === "string" ? answer.detail : "";
				if (answer.ok === true) {
					setNotice({ tone: "ok", text: okText });
					onSaved();
				} else {
					setNotice({ tone: message === "" && detail === "" ? "error" : "error", text: message !== "" ? message : detail !== "" ? detail : t("telegramSaveFailed") });
				}
				setPhase("idle");
			};

			const save = async () => {
				setPhase("saving");
				setNotice(null);
				try {
					const answer = await postJson(TELEGRAM_ROUTE, { action: "save", token });
					if (!alive.current) return;
					if (answer.ok === true) {
						setToken("");
						settle(answer, token.trim() === "" ? t("telegramForgotten") : t("telegramSaved"));
						return;
					}
					settle(answer, t("telegramSaved"));
				} catch (error) {
					if (!alive.current) return;
					setNotice({ tone: "error", text: `${t("telegramSaveFailed")}: ${error instanceof Error ? error.message : String(error)}` });
					setPhase("idle");
				}
			};

			const check = async () => {
				setPhase("checking");
				setNotice(null);
				try {
					const answer = await postJson(TELEGRAM_ROUTE, { action: "check", token });
					if (!alive.current) return;
					const status = typeof answer.status === "string" ? answer.status : "";
					const detail = typeof answer.detail === "string" ? answer.detail : "";
					if (status === "ok") {
						// The verdict is about the saved token: a check of a typed value describes
						// that bot, and showing it under this card would name another delivery.
						if (token.trim() === "") {
							const delivery = answer.delivery;
							setProbe(delivery !== undefined && delivery !== null ? delivery : null);
						} else {
							// A check of a typed value says nothing about the saved bot's delivery.
							setProbe(null);
						}
						setNotice({ tone: "ok", text: detail === "" ? t("telegramCheckOk") : `${t("telegramCheckOk")} ${detail}` });
					} else if (status === "missing") {
						setNotice({ tone: "warn", text: t("telegramCheckMissing") });
					} else {
						setNotice({ tone: "error", text: detail !== "" ? detail : t("telegramSaveFailed") });
					}
					setPhase("idle");
				} catch (error) {
					if (!alive.current) return;
					setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
					setPhase("idle");
				}
			};

			const forget = async () => {
				setPhase("forgetting");
				setNotice(null);
				try {
					const answer = await postJson(TELEGRAM_ROUTE, { action: "forget" });
					if (!alive.current) return;
					setToken("");
					settle(answer, t("telegramForgotten"));
				} catch (error) {
					if (!alive.current) return;
					setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
					setPhase("idle");
				}
			};

			const saveUsers = async () => {
				setUsersPhase("saving");
				setUsersNotice(null);
				try {
					const answer = await postJson(TELEGRAM_ROUTE, { action: "users", users: usersDraft ?? storedUsers });
					if (!alive.current) return;
					if (answer.ok === true) {
						setUsersDraft(null);
						setUsersNotice({ tone: "ok", text: t("telegramUsersSaved") });
						onSaved();
					} else {
						const message = typeof answer.message === "string" ? answer.message : "";
						setUsersNotice({ tone: "error", text: message !== "" ? message : t("telegramUsersFailed") });
					}
				} catch (error) {
					if (!alive.current) return;
					setUsersNotice({ tone: "error", text: `${t("telegramUsersFailed")}: ${error instanceof Error ? error.message : String(error)}` });
				}
				setUsersPhase("idle");
			};

			// Mirroring is a single grant, not a form: the Host stores it on its own record
			// and the card reads it back from what `onSaved` reloads. Until the reload
			// arrives the new value is shown optimistically, so the label does not jump back
			// under the finger that just pressed it.
			const storedEcho = telegram?.echo === true;
			const [echoPending, setEchoPending] = React.useState(null);
			const [echoPhase, setEchoPhase] = React.useState("idle");
			const [echoNotice, setEchoNotice] = React.useState(null);
			React.useEffect(() => { setEchoPending(null); }, [storedEcho]);

			const toggleEcho = async () => {
				const wanted = !(echoPending ?? storedEcho);
				setEchoPhase("saving");
				setEchoNotice(null);
				try {
					const answer = await postJson(TELEGRAM_ROUTE, { action: "echo", echo: wanted });
					if (!alive.current) return;
					if (answer.ok === true) {
						setEchoPending(wanted);
						onSaved();
					} else {
						const message = typeof answer.message === "string" ? answer.message : "";
						setEchoNotice(message !== "" ? message : t("telegramEchoFailed"));
					}
				} catch (error) {
					if (!alive.current) return;
					setEchoNotice(`${t("telegramEchoFailed")}: ${error instanceof Error ? error.message : String(error)}`);
				}
				setEchoPhase("idle");
			};

			const rows = [];
			rows.push(h("div", { className: "ma_field", key: "token" }, [
				h("label", { className: "ma_label", key: "label", htmlFor: "ma-telegram-token" }, t("telegramTokenLabel")),
				h("input", {
					id: "ma-telegram-token",
					className: "ma_input",
					key: "input",
					type: "password",
					value: token,
					placeholder: configured ? t("telegramTokenPlaceholder") : "",
					autoComplete: "off",
					spellCheck: false,
					disabled: !writable || busy,
					onChange: (event) => { setToken(event.target.value); setNotice(null); },
				}),
				h("p", { className: "ma_hint", key: "stored" }, tokenHint()),
			]));

			const buttons = [
				h("button", { type: "button", className: "ma_button", key: "save", disabled: !writable || busy, onClick: () => { void save(); } }, phase === "saving" ? t("telegramSaving") : t("telegramSave")),
				h("button", { type: "button", className: "ma_button", key: "check", disabled: busy, onClick: () => { void check(); } }, phase === "checking" ? t("telegramChecking") : t("telegramCheck")),
			];
			if (configured && writable) {
				buttons.push(h("button", { type: "button", className: "ma_button", key: "forget", disabled: busy, onClick: () => { void forget(); } }, t("telegramForget")));
			}
			rows.push(h("div", { className: "ma_row", key: "buttons" }, buttons));

			if (notice !== null) {
				rows.push(h("p", {
					className: notice.tone === "ok" ? "ma_hint" : notice.tone === "warn" ? "ma_hint" : "ma_error",
					key: "notice",
					role: "status",
				}, notice.text));
			}
			if (typeof telegram?.username === "string" && telegram.username !== "") {
				rows.push(h("p", { className: "ma_hint", key: "bot" }, `${t("telegramBotKnown")}@${telegram.username}`));
			}
			if (typeof telegram?.problem === "string" && telegram.problem !== "") {
				rows.push(h("p", { className: "ma_error", key: "problem" }, telegram.problem));
			}
			const fromEnvironment = (source) => typeof source === "string" && source !== "file";
			if (writable && fromEnvironment(telegram?.source)) {
				rows.push(h("p", { className: "ma_hint", key: "env" }, t("telegramFromEnv")));
			}
			if (!writable) {
				rows.push(h("p", { className: "ma_error", key: "readonly" }, t("telegramUnwritable")));
			}
			rows.push(h("p", { className: "ma_hint", key: "check-hint" }, t("telegramCheckHint")));

			// The accounts the bot answers, edited as one line per id. The card shows the
			// stored list, so a save can be compared against what is really there.
			rows.push(h("div", { className: "ma_field", key: "users" }, [
				h("label", { className: "ma_label", key: "label", htmlFor: "ma-telegram-users" }, t("telegramUsersLabel")),
				h("textarea", {
					id: "ma-telegram-users",
					className: "ma_input",
					key: "input",
					rows: 3,
					value: usersDraft ?? storedUsers,
					placeholder: t("telegramUsersPlaceholder"),
					autoComplete: "off",
					spellCheck: false,
					disabled: !writable || usersPhase !== "idle",
					onChange: (event) => { setUsersDraft(event.target.value); setUsersNotice(null); },
				}),
				h("p", { className: "ma_hint", key: "hint" }, t("telegramUsersHint")),
			]))
			rows.push(h("div", { className: "ma_row", key: "users-buttons" }, [
				h("button", {
					type: "button",
					className: "ma_button",
					key: "save-users",
					disabled: !writable || usersPhase !== "idle" || usersDraft === null || usersDraft === storedUsers,
					onClick: () => { void saveUsers(); },
				}, usersPhase === "saving" ? t("telegramUsersSaving") : t("telegramUsersSave")),
			]));
			if (typeof telegram?.users?.problem === "string" && telegram.users.problem !== "") {
				rows.push(h("p", { className: "ma_error", key: "users-problem" }, `${t("telegramUsersProblem")}${telegram.users.problem}`));
			} else if (Array.isArray(telegram?.users?.users) && telegram.users.users.length === 0) {
				rows.push(h("p", { className: "ma_hint", key: "users-empty" }, t("telegramUsersEmpty")));
			}
			if (usersNotice !== null) {
				rows.push(h("p", {
					className: usersNotice.tone === "ok" ? "ma_hint" : "ma_error",
					key: "users-notice",
					role: "status",
				}, usersNotice.text));
			}

			// Where Telegram actually delivers, which is the difference between a saved
			// token and a bot that answers. Without a token there is no bot to deliver
			// to, and every wording of this block would name the wrong problem.
			const webhook = telegram?.webhook;
			if (configured && webhook !== undefined && webhook !== null) {
				const state = typeof webhook.state === "string" ? webhook.state : "";
				const lines = [h("p", { className: "ma_label", key: "label" }, t("telegramWebhookLabel"))];
				// These are the states the Host reports for its own arrangement: it is
				// serving once the webhook points here, error when one cannot be arranged,
				// and idle when there is nothing to arrange or nothing registered yet.
				if (state === "serving") {
					lines.push(h("p", { className: "ma_hint", key: "state" }, `${t("telegramWebhookReady")} ${String(webhook.url ?? "")}`.trim()));
				} else if (state === "error") {
					// `error` is every way the arrangement can fail, including a refused
					// `setWebhook`; only a missing address is worded as a missing variable.
					const why = typeof webhook.message === "string" ? webhook.message : "";
					lines.push(h("p", { className: "ma_error", key: "state" }, why !== ""
						? `${t("telegramWebhookError")}${why}`
						: `${t("telegramWebhookUnavailable")}${String(webhook.baseVariable ?? "")}.`));
				} else {
					lines.push(h("p", { className: "ma_hint", key: "state" }, t("telegramWebhookNone")));
				}
				if (typeof webhook.url === "string" && webhook.url !== "" && state !== "serving") {
					lines.push(h("p", { className: "ma_hint", key: "wanted" }, `${t("telegramWebhookWanted")}${webhook.url}`));
				}
				// What Telegram answered on the last Check. The Host can only report
				// the arrangement it made itself; a webhook registered elsewhere is
				// visible in that answer and nowhere else.
				if (probe !== null) {
					const probed = typeof probe.state === "string" ? probe.state : "";
					const why = typeof probe.message === "string" ? probe.message : "";
					const detail = typeof probe.url === "string" && probe.url !== "" ? ` ${probe.url}` : "";
					// The line above already names the arrangement this Host made, so the
					// verdict is shown only where it disagrees: that is when it says something
					// the card cannot know on its own.
					if (probed === "elsewhere") {
						lines.push(h("p", { className: "ma_error", key: "probe" }, `${t("telegramWebhookElsewhere")}${String(probe.url ?? "")}`));
					} else if (probed === "none" && state === "serving") {
						lines.push(h("p", { className: "ma_error", key: "probe" }, t("telegramWebhookNone")));
					} else if (probed === "ready" && state !== "serving") {
						lines.push(h("p", { className: "ma_hint", key: "probe" }, `${t("telegramWebhookReady")}${detail}`));
					} else if (probed !== "ready" && probed !== "none") {
						// A failed read has no localized wording of its own, so the Host's own
						// sentence stands; a missing address is an error and is toned like one.
						lines.push(h("p", {
							className: probed === "unavailable" ? "ma_error" : "ma_hint",
							key: "probe",
						}, why !== "" ? why : t("telegramWebhookUnknown")));
					}
				}
				rows.push(h("div", { className: "ma_field", key: "webhook" }, lines));
			}

			// The mirror is last because it needs a bot to mean anything: with no token
			// there is no chat to mirror into, and a command that stores a value nobody
			// reads is worse than no command. It stays visible while the token itself is
			// unwritable, because the grant is stored apart from the token.
			if (configured) {
				const echoOn = echoPending ?? storedEcho;
				const echoBusy = echoPhase !== "idle" || !writable;
				// The shape the answer-notification rows already use: a dot with the state
				// spelled out beside it, then one button whose label is the next action. A
				// switch reads as something that applies at once, and this one is read per
				// message, so both states are worth saying in words on a phone.
				const echoLines = [
					h("span", { className: "ma_label", key: "label" }, t("telegramEchoLabel")),
					h("div", { className: "ma_status", key: "status" }, [
						h("span", { className: "ma_dot", "data-state": echoOn ? "serving" : undefined, key: "dot" }),
						h("span", { key: "text" }, echoOn ? t("telegramEchoOn") : t("telegramEchoOff")),
					]),
					h("p", { className: "ma_hint", key: "hint" }, t("telegramEchoHint")),
					h("div", { className: "ma_row", key: "control" }, h("button", {
						type: "button",
						className: "ma_button",
						disabled: echoBusy,
						onClick: () => { void toggleEcho(); },
					}, echoOn ? t("telegramEchoDisable") : t("telegramEchoEnable"))),
				];
				if (echoNotice !== null) {
					echoLines.push(h("p", {
						className: "ma_error",
						key: "notice",
						role: "status",
					}, echoNotice));
				}
				rows.push(h("div", { className: "ma_field", key: "echo" }, echoLines));
			}

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("telegramTitle")),
				h("p", { className: "ma_intro", key: "intro" }, t("telegramIntro")),
				...rows,
			]);
		}

		/**
		 * The six gesture switches. Drawn like the mirror row — a dot, the state
		 * in words, one button that names the next action — because a phone has
		 * to read both states without remembering what a switch position means.
		 *
		 * The card sits beside the mirror rather than inside it: the gestures
		 * belong to the page, and a workspace with no bot still has a chat list
		 * to open. A save updates the live listeners itself, so the thumb that
		 * pressed the button does not have to reload the page to feel the change.
		 */
		function GesturesCard({ t, gestures, onSaved }) {
			const stored = normalizeGestureFlags(gestures);
			const signature = GESTURE_FLAG_KEYS.map((key) => (stored[key] ? "1" : "0")).join("");
			const [pending, setPending] = React.useState(null);
			const [phase, setPhase] = React.useState("idle");
			const [notice, setNotice] = React.useState(null);
			const alive = React.useRef(true);
			React.useEffect(() => () => { alive.current = false; }, []);
			// A reload that brings the stored value back drops the optimistic copy,
			// so the card cannot keep showing a flag the Host refused.
			React.useEffect(() => { setPending(null); }, [signature]);
			const current = pending ?? stored;

			const toggle = async (key) => {
				const wanted = current[key] !== true;
				setPhase(key);
				setNotice(null);
				try {
					const answer = await postJson(GESTURES_ROUTE, { action: "gestures", flag: key, value: wanted });
					if (!alive.current) return;
					if (answer.ok === true) {
						const next = normalizeGestureFlags(answer.gestures ?? { ...current, [key]: wanted });
						gestureEpoch += 1;
						setPending(next);
						gestureControls?.update(next);
						onSaved?.();
					} else {
						const message = typeof answer.message === "string" ? answer.message : "";
						setNotice(message !== "" ? message : t("gesturesFailed"));
					}
				} catch (error) {
					if (!alive.current) return;
					setNotice(`${t("gesturesFailed")}: ${error instanceof Error ? error.message : String(error)}`);
				}
				setPhase("idle");
			};

			const rows = GESTURE_FLAG_KEYS.map((key) => {
				const on = current[key] === true;
				const [labelKey, hintKey] = GESTURE_TEXT[key];
				return h("div", { className: "ma_field", key }, [
					h("span", { className: "ma_label", key: "label" }, t(labelKey)),
					h("div", { className: "ma_status", key: "status" }, [
						h("span", { className: "ma_dot", "data-state": on ? "serving" : undefined, key: "dot" }),
						h("span", { key: "text" }, on ? t("gesturesOn") : t("gesturesOff")),
					]),
					h("p", { className: "ma_hint", key: "hint" }, t(hintKey)),
					h("div", { className: "ma_row", key: "control" }, h("button", {
						type: "button",
						className: "ma_button",
						"data-gesture": key,
						disabled: phase !== "idle",
						onClick: () => { void toggle(key); },
					}, on ? t("gesturesDisable") : t("gesturesEnable"))),
				]);
			});
			if (notice !== null) {
				rows.push(h("p", { className: "ma_error", key: "notice", role: "status" }, notice));
			}
			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("gesturesTitle")),
				h("p", { className: "ma_intro", key: "intro" }, t("gesturesIntro")),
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
					// The card draws from the page's copy of the mute list, and the status
					// route reports the same block: one write keeps the card, the row
					// markers and the notifier on the same picture.
					applyMuteFacts(body.notifications);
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
				// The bot needs no publication, so its card is drawn whether or not the
				// internet half exists — a LAN-only setup can still use the bot.
				if (body.telegram !== undefined && body.telegram !== null) {
					cards.push(h(TelegramCard, {
						key: "telegram",
						t,
						telegram: body.telegram,
						onSaved: () => { void load(false); },
					}));
				}
			}

			return h("section", { className: "ma_section" }, [
				h("h2", { className: "ma_heading", key: "title" }, t("title")),
				h("p", { className: "ma_intro", key: "intro" }, t("intro")),
				...cards,
				h(GesturesCard, {
					t,
					key: "gestures",
					gestures: body?.gestures,
					onSaved: () => { void load(false); },
				}),
				h(NotificationCard, { t, key: "notifications", push: body?.push }),
				// A Host that predates the mute list reports no block; drawing the card
				// would offer switches nothing reads.
				body?.notifications !== undefined && body?.notifications !== null
					? h(MutedCard, { t, key: "muted" })
					: null,
			]);
		}

		/**
		 * Notification switch shown on the Settings page. The permission state is
		 * read from the browser rather than tracked here, because a user can revoke
		 * it in the site settings while this page stays open.
		 */
		function NotificationCard({ t, push }) {
			const [permission, setPermission] = React.useState(notificationPermission);
			const [enabled, setEnabled] = React.useState(notificationsEnabled);
			const [notice, setNotice] = React.useState(null);
			// Whether this browser's own subscription exists, which the Host's count
			// cannot answer: two phones may be subscribed to the same Host.
			const [subscribed, setSubscribed] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const alive = React.useRef(true);

			React.useEffect(() => () => { alive.current = false; }, []);

			// Read the browser's own subscription on every mount, and again when the Host
			// reports a key: the state belongs to the browser, not to the status body.
			React.useEffect(() => {
				let live = true;
				void currentPushSubscription().then((subscription) => {
					if (live && alive.current) setSubscribed(subscription !== undefined);
				});
				return () => { live = false; };
			}, [push?.publicKey]);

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
				// The switch covers every notification about an answer, so turning it off
				// must also stop the ones the Host would deliver with no page open; turning
				// it back on re-arms them where this browser can hold a subscription.
				if (!next) {
					void unsubscribePush().then(() => { if (alive.current) setSubscribed(false); });
				} else if (subscribed === false) {
					// The key is no longer a precondition here: `subscribePush` asks the Host
					// for one, which is where the pair is minted on a first subscription.
					void subscribePush(push?.publicKey).then((verdict) => {
						if (alive.current) setSubscribed(verdict === null);
					});
				}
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

			const test = async () => {
				const verdict = await showAnswerNotification({
					title: t("notifyUntitled"),
					body: t("notifyTestBody"),
					tag: "dsh-answer-test",
				});
				if (!alive.current) return;
				// The button used to swallow every reason, so a phone showed nothing and
				// said nothing; the sentence is the whole point of the test here.
				if (verdict === null) setNotice({ kind: "ok", text: t("notifyTestSent") });
				else if (verdict === "no-worker") setNotice({ kind: "error", text: t("notifyTestNoWorker") });
				else if (verdict === "unsupported") setNotice({ kind: "error", text: t("notifyTestUnavailable") });
				else if (verdict === "permission") setNotice({ kind: "error", text: t("notifyDenied") });
				else setNotice({ kind: "error", text: t("notifyTestRefused") });
			};

			// Background delivery is arranged separately from the switch above: the
			// switch decides whether this page reports a finished turn, while a
			// subscription lets the Host report it with no page open at all.
			const subscribe = async () => {
				setBusy(true);
				setNotice(null);
				const verdict = await subscribePush(push?.publicKey);
				if (!alive.current) return;
				setBusy(false);
				if (verdict === null) {
					setSubscribed(true);
					setNotice({ kind: "ok", text: t("notifyPushOn") });
				} else if (verdict === "unsupported") setNotice({ kind: "error", text: t("notifyPushNeedsHttps") });
				else if (verdict === "permission") setNotice({ kind: "error", text: t("notifyDenied") });
				else if (verdict === "no-key") setNotice({ kind: "error", text: t("notifyPushNoKey") });
				else setNotice({ kind: "error", text: t("notifyPushFailed") });
			};

			const unsubscribe = async () => {
				setBusy(true);
				setNotice(null);
				await unsubscribePush();
				if (!alive.current) return;
				setSubscribed(false);
				setBusy(false);
			};

			// The Host sends this one through the push service, so it arrives even
			// though the click happened in this page: the point of the test is the
			// path a real answer takes, not `showNotification()` itself.
			const testPush = async () => {
				setBusy(true);
				setNotice(null);
				try {
					const answer = await postJson(PUSH_ROUTE, { action: "test" });
					if (!alive.current) return;
					if (answer.ok === true) setNotice({ kind: "ok", text: t("notifyPushTestSent") });
					else setNotice({ kind: "error", text: typeof answer.message === "string" && answer.message !== "" ? answer.message : t("notifyPushFailed") });
				} catch (error) {
					if (!alive.current) return;
					console.warn("[mobile-access] the test push failed:", error);
					setNotice({ kind: "error", text: t("notifyPushFailed") });
				} finally {
					if (alive.current) setBusy(false);
				}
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
			// Background delivery is a block of its own, because it outlives the page:
			// everything above is about a page that is open.
			if (pushAvailable()) {
				const pushRows = [];
				pushRows.push(h("div", { className: "ma_status", key: "push-state" }, [
					h("span", { className: "ma_dot", "data-state": subscribed === true ? "serving" : undefined, key: "dot" }),
					h("span", { key: "text" }, subscribed === true ? t("notifyPushOn") : t("notifyPushOff")),
				]));
				pushRows.push(h("p", { className: "ma_hint", key: "push-hint" }, t("notifyPushHint")));
				const pushButtons = [];
				if (subscribed === true) {
					pushButtons.push(h("button", { type: "button", className: "ma_button", key: "off", disabled: busy, onClick: () => { void unsubscribe(); } }, t("notifyPushDisable")));
					pushButtons.push(h("button", { type: "button", className: "ma_button", key: "test", disabled: busy, onClick: () => { void testPush(); } }, t("notifyPushTest")));
				} else {
					pushButtons.push(h("button", { type: "button", className: "ma_button", key: "on", disabled: busy || permission !== "granted", onClick: () => { void subscribe(); } }, t("notifyPushEnable")));
				}
				pushRows.push(h("div", { className: "ma_row", key: "push-buttons" }, pushButtons));
				rows.push(h("div", { className: "ma_field", key: "push" }, [
					h("p", { className: "ma_label", key: "push-title" }, t("notifyPushTitle")),
					...pushRows,
				]));
			} else if (permission !== "unsupported" && permission !== "denied") {
				// The same HTTPS address the worker needs: on the plain Wi-Fi address the
				// browser exposes neither a worker nor the Push API, so a button here
				// would only promise what cannot happen.
				rows.push(h("p", { className: "ma_hint", key: "push-https" }, t("notifyPushNeedsHttps")));
			}
			if (isDesktopShell()) {
				rows.push(h("p", { className: "ma_hint", key: "system" }, t("notifySystemHint")));
			}
			if (notice !== null) {
				rows.push(h("p", { className: notice.kind === "ok" ? "ma_hint" : "ma_error", key: "notice" }, notice.text));
			}
			rows.push(h("p", { className: "ma_hint", key: "limit" }, t("notifyLimit")));

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("notifyTitle")),
				h("p", { className: "ma_intro", key: "intro" }, t("notifyIntro")),
				...rows,
			]);
		}

		/**
		 * The muted chats and workspaces, with the buttons that bring them back.
		 *
		 * Muting starts where the chat or the workspace is — its own menu — because
		 * that is where the idea occurs. This card exists so the list can be read and
		 * undone without hunting for a chat that has gone quiet, and so a workspace
		 * switch does not need a row menu on every platform.
		 */
		function MutedCard({ t }) {
			useMuteRevision();
			const [phase, setPhase] = React.useState(null);
			const [notice, setNotice] = React.useState(null);
			const alive = React.useRef(true);
			React.useEffect(() => () => { alive.current = false; }, []);

			const facts = muteFacts;
			if (facts === null) return null;

			const toggle = async (change, key) => {
				setPhase(key);
				setNotice(null);
				try {
					const answer = await postMute(change);
					if (!alive.current) return;
					if (answer.ok !== true) {
						const message = typeof answer.message === "string" ? answer.message : "";
						setNotice(message !== "" ? message : t("notifyMutedFailed"));
					}
				} catch (error) {
					if (!alive.current) return;
					setNotice(`${t("notifyMutedFailed")}: ${error instanceof Error ? error.message : String(error)}`);
				}
				if (alive.current) setPhase(null);
			};

			const button = (change, key, label) => h("button", {
				type: "button",
				className: "ma_button",
				key: "action",
				disabled: phase !== null,
				onClick: () => { void toggle(change, key); },
			}, label);

			const rows = [];
			rows.push(h("p", { className: "ma_label", key: "workspaces-label" }, t("notifyMutedWorkspacesLabel")));
			if (facts.workspaceList.length === 0) {
				rows.push(h("p", { className: "ma_hint", key: "workspaces-empty" }, t("notifyMutedWorkspacesEmpty")));
			} else {
				rows.push(h("div", { className: "ma_field", key: "workspaces" }, facts.workspaceList.map((workspace) => h("div", {
					className: "ma_muted_row",
					key: workspace.id,
				}, [
					h("div", { className: "ma_status", key: "state" }, [
						h("span", { className: "ma_dot", "data-state": workspace.muted ? undefined : "serving", key: "dot" }),
						h("span", { className: "ma_muted_name", key: "name" }, workspace.title !== "" ? workspace.title : t("notifyUntitled")),
					]),
					button({
						action: workspace.muted ? "unmute" : "mute",
						kind: "workspace",
						id: workspace.id,
					}, `workspace:${workspace.id}`, workspace.muted ? t("notifyMutedUnmute") : t("notifyMutedMute")),
				]))));
			}
			rows.push(h("p", { className: "ma_label", key: "chats-label" }, t("notifyMutedChatsLabel")));
			if (facts.mutedChats.length === 0) {
				rows.push(h("p", { className: "ma_hint", key: "chats-empty" }, t("notifyMutedChatsEmpty")));
			} else {
				rows.push(h("div", { className: "ma_field", key: "chats" }, facts.mutedChats.map((chat) => h("div", {
					className: "ma_muted_row",
					key: chat.id,
				}, [
					h("span", { className: "ma_muted_name", key: "name" }, chat.title !== "" ? chat.title : t("notifyUntitled")),
					button({
						action: "unmute",
						kind: "session",
						id: chat.id,
					}, `session:${chat.id}`, t("notifyMutedUnmute")),
				]))));
			}
			rows.push(h("p", { className: "ma_hint", key: "hint" }, t("notifyMutedHint")));
			if (facts.problem !== undefined) {
				rows.push(h("p", { className: "ma_error", key: "problem" }, `${t("notifyMutedProblem")}${facts.problem}`));
			}
			if (notice !== null) {
				rows.push(h("p", { className: "ma_error", key: "notice", role: "status" }, notice));
			}

			return h("div", { className: "ma_card" }, [
				h("p", { className: "ma_label", key: "title" }, t("notifyMutedTitle")),
				h("p", { className: "ma_intro", key: "intro" }, t("notifyMutedIntro")),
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

		/**
		 * Directory-flow holes `ui-workspace` leaves empty until a picker occupies them.
		 *
		 * The adaptive `directory-picker` row is disabled so a phone gets the in-app
		 * browser instead of the Desktop chooser. That row's browser half is also what
		 * fills these holes; with it gone, "Add workspace" is not rendered at all.
		 * The browse factory stays registered by the web-app roster. This occupant
		 * only forwards the hole's conversation to that factory.
		 */
		const DIRECTORY_FLOW_HOLES = [
			"conversation.hero.workspace.directoryFlow",
			"sidebar.workspaces.directoryFlow",
			"workspace.picker.directoryFlow",
		];

		/**
		 * Show the in-app directory browser for one add-workspace request.
		 * @param props - the hole owner conversation and the framework factory renderer.
		 */
		function BrowseDirectoryFlow(props) {
			if (typeof props.renderFactorySlot !== "function") return null;
			return props.renderFactorySlot("directory.browser.web", {
				open: props.open,
				busy: props.busy,
				onPicked: props.onPicked,
				onCancel: props.onCancel,
				onError: props.onError,
			}, { fallback: null });
		}

		/**
		 * Services this browser module registers into.
		 *
		 * `layout` is the shell's own controller: it owns the phone drawer, so the edge
		 * swipe asks it to toggle instead of moving layout state by hand. Declaring it
		 * changes nothing about when this plugin mounts — the `shell.overlay` slot it
		 * already registers into is published by that same bundle, so the shell is here
		 * in any composition that can mount this plugin at all.
		 *
		 * `contextMenus` is what the chat and workspace rows are contributed to. The
		 * package is declared in `dsh.client.inject` as well: a bundle that names a
		 * service it does not compose would otherwise mount against a missing one.
		 */
		const inject = ["slots", "locale", "connection", "layout", "contextMenus"];

		/**
		 * How long a page must stay hidden before its socket is assumed lost.
		 *
		 * A hidden page keeps running its socket, and the Host keeps pinging it, so
		 * hiding the app is not by itself a reason to drop a working connection:
		 * doing that re-downloads state the page already had, shows "connecting" for
		 * no reason, and makes every return from another app pay for a full rebuild.
		 * A page the system suspends reports the lost socket itself when it wakes, so
		 * this threshold only has to cover a phone that was asleep long enough for no
		 * notice to survive — a real sleep, not a glance away.
		 */
		const WAKE_AFTER_SLEEP_MS = 300000;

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

			// Add workspace is hidden while these holes are empty. Disabling the
			// adaptive picker removes its occupant, so this bundle puts the browse
			// dialog back on every add-workspace entry, including the phone.
			for (const name of DIRECTORY_FLOW_HOLES) {
				ctx.slots.inject(name, () => ctx.slots.register({ name }, BrowseDirectoryFlow));
			}

			// The phone's drawer is the shell's, but nothing in the shell opens it by
			// gesture: below 768 px the sidebar is a modal panel behind a mask, and a
			// thumb finds an edge swipe long before it finds a toolbar button. The
			// same effect now owns the wider swipes and the in-app Back; each flag
			// removes its own listeners, and the edge-only flag keeps the original
			// swipe. Flags start on — that is the default — and a later read of the
			// gesture route corrects them if the Host has stored something else.
			ctx.effect(() => {
				const handle = installNavigationGestures(ctx);
				let stale = false;
				const epoch = gestureEpoch;
				void readStoredGestures().then((flags) => {
					if (stale || epoch !== gestureEpoch) return;
					handle.update(flags);
				}).catch(() => {
					// A read that fails leaves the defaults, which are on.
				});
				return () => {
					stale = true;
					handle.stop();
				};
			}, "mobile-access: drawer swipe");

			// The archive toast (and the other top toasts) can be swiped away.
			// It is not one of the gesture switches: turning those off must not
			// leave a banner that can only be waited out.
			ctx.effect(() => installToastSwipe(resolveView()), "mobile-access: toast swipe");

			// Coming back to a page that was away is when a dead socket has to be
			// replaced, and going through the normal backoff would keep the app on
			// "connecting" longer than the user is willing to wait. The retry is placed
			// here for the cases the connection itself has already noticed — no network,
			// a peer that closed, a retry stuck in flight, a page restored from the
			// back/forward cache — while a socket that is still up is kept as it is.
			ctx.effect(() => {
				let hiddenAt = document.visibilityState === "visible" ? undefined : Date.now();
				const wake = (why) => {
					let connection;
					try {
						connection = ctx.get("connection");
					} catch {
						return;
					}
					if (connection === undefined || typeof connection.reconnect !== "function") return;
					// Read through the observable rather than a guess: a page that slept in
					// the middle of a retry is still "disconnected" here and needs the reset
					// immediately, and a page restored from the back/forward cache is stale
					// whatever it claims.
					let state;
					try {
						state = connection.state?.getSnapshot?.();
					} catch {
						state = undefined;
					}
					const slept = hiddenAt === undefined ? 0 : Date.now() - hiddenAt;
					// A connection that still reports itself healthy is left alone: the Host
					// pings it every two seconds, the browser answers for a hidden page, and a
					// peer that really went away closes the socket — which the connection
					// already turns into a retry. Forcing `reconnect()` here would only throw
					// away a live generation, so every return to the app would re-read the whole
					// workspace instead of showing what it already has.
					if (state === "connected" && why !== "restore" && slept < WAKE_AFTER_SLEEP_MS) return;
					try {
						connection.reconnect();
					} catch (error) {
						console.warn("[mobile-access] could not resume the connection:", error);
					}
				};
				const onVisibility = () => {
					if (document.visibilityState === "visible") {
						wake("visible");
						return;
					}
					hiddenAt = Date.now();
				};
				// A page restored from the back/forward cache never re-runs its scripts,
				// so this is the only notice that the socket is stale there.
				const onPageShow = (event) => {
					if (event?.persisted === true) wake("restore");
				};
				document.addEventListener("visibilitychange", onVisibility);
				window.addEventListener("pageshow", onPageShow);
				return () => {
					document.removeEventListener("visibilitychange", onVisibility);
					window.removeEventListener("pageshow", onPageShow);
				};
			}, "mobile-access: resume connection");

			// The worker is registered on every page, not only when the user opens
			// Settings: a notification about a finished turn can arrive before the
			// switch was ever looked at, and registering only after a click would
			// mean the first answer after a reload is silent.
			ctx.effect(() => {
				registerNotificationWorker();
				const container = notificationWorker();
				if (container === undefined) return () => {};
				// A click on a worker notification cannot come back as a callback in
				// this page, so the worker names the chat instead and it is opened here.
				const onMessage = (event) => {
					const data = event.data;
					if (data === null || typeof data !== "object") return;
					if (data.type === "push-resubscribe") {
						// The browser rotated the subscription on its own, which only a page can
						// mend: the Host's public key lives in the status route, and the new
						// endpoint has to be stored again. The switch is honoured, so a phone that
						// turned delivery off is not quietly subscribed by a rotation.
						if (!notificationsEnabled()) return;
						void readStatus(false).then((body) => subscribePush(body?.push?.publicKey)).catch((error) => {
							console.warn("[mobile-access] the subscription was not renewed:", error);
						});
						return;
					}
					if (data.type !== "open-session" || typeof data.sessionId !== "string") return;
					openChatSession(ctx, data.sessionId);
				};
				container.addEventListener("message", onMessage);
				return () => container.removeEventListener("message", onMessage);
			}, "mobile-access: notification worker");

			// Background delivery is armed by the page itself, not by the Settings
			// button. A phone that never opened that page had no subscription at all —
			// so the Host had nobody to push to — which is why notifications only
			// arrived while the app was in front. Arming happens after the worker is
			// registered (the subscription needs an active registration) and again
			// whenever the page comes back, because a phone suspends it while asleep
			// and Android may have dropped the endpoint in the meantime.
			ctx.effect(() => {
				let armingTimer;
				const arm = () => {
					void armPush().catch((error) => {
						console.warn("[mobile-access] background delivery was not armed:", error);
					});
				};
				const armSoon = () => {
					clearTimeout(armingTimer);
					// A moment after load rather than during it: the worker registration and
					// the status fetch both start now, and subscribing before either settles
					// would spend a request on a race instead of on a subscription.
					armingTimer = setTimeout(arm, ARM_DELAY_MS);
				};
				const onReturn = () => {
					if (document.visibilityState === "visible") armSoon();
				};
				armSoon();
				document.addEventListener("visibilitychange", onReturn);
				window.addEventListener("focus", onReturn);
				return () => {
					clearTimeout(armingTimer);
					document.removeEventListener("visibilitychange", onReturn);
					window.removeEventListener("focus", onReturn);
				};
			}, "mobile-access: arm background delivery");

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

			// The file the right sidebar is previewing, saved from the header. A fresh id
			// adds a cell beside the shipped desktop control instead of replacing it,
			// and that control draws nothing away from the desktop, so this is the only
			// thing in that header on a phone.
			ctx.slots.inject("sidebar.right.tab.document.actions", () => ctx.slots.register({
				name: "sidebar.right.tab.document.actions",
				id: "mobile-access.download",
				order: 100,
				locale: NS,
			}, DocumentDownloadAction));

			// The frame-wide overlay renders in every column, so one headless entry
			// here hears every finished turn regardless of which chat is open.
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "mobile-access.answer-notifier",
				locale: NS,
				inject: () => ({
					openSession: (sessionId) => openChatSession(ctx, sessionId),
					// Read through the page's live workspace snapshot at the moment a turn
					// finishes, so a chat created in a muted workspace is silent on its
					// first answer instead of on the second after a refresh.
					isMuted: (sessionId) => isMutedSession(sessionId, workspaceSnapshotOf(ctx)),
				}),
			}, AnswerNotifierSeat));

			// The mark beside a muted chat: the same list, read fresh for each row.
			ctx.slots.inject("sidebar.session.row.trailing", () => ctx.slots.register({
				name: "sidebar.session.row.trailing",
				id: "mobile-access.muted",
				order: 0,
				locale: NS,
				inject: () => ({
					isMuted: (sessionId) => isMutedSession(sessionId, workspaceSnapshotOf(ctx)),
				}),
			}, MutedChatMark));

			// Glyphs for the two menu actions. A key the menu cannot resolve would
			// render the row without its icon beside the shipped ones that have one.
			ctx.slots.inject("contextMenu.icon", () => ctx.slots.register({
				name: "contextMenu.icon",
				key: "mobile-access.bell-off",
			}, BellOffIcon));
			ctx.slots.inject("contextMenu.icon", () => ctx.slots.register({
				name: "contextMenu.icon",
				key: "mobile-access.bell",
			}, BellOnIcon));

			registerNotificationMenus(ctx, t);

			// The mute list is read on load and again on every return to the
			// foreground: a chat muted from another device, or a workspace muted while
			// this page slept, must silence the next banner without a reload.
			ctx.effect(() => {
				let live = true;
				const refresh = () => {
					void readMuteFacts().then((facts) => {
						if (live) applyMuteFacts(facts);
					}, () => {
						// A read that failed leaves the previous list in place. A page that
						// has never read one stays unmuted, which is the louder of the two
						// failures and therefore the safe one.
					});
				};
				refresh();
				const onReturn = () => { if (document.visibilityState === "visible") refresh(); };
				document.addEventListener("visibilitychange", onReturn);
				window.addEventListener("focus", onReturn);
				return () => {
					live = false;
					document.removeEventListener("visibilitychange", onReturn);
					window.removeEventListener("focus", onReturn);
				};
			}, "mobile-access: muted chats");
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
