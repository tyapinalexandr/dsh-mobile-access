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
			telegramEchoHint: "Send your own messages and the final answer of every turn to this chat. Only the workspace chats bound to Telegram are mirrored; the setting takes effect on the next message.",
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
			gesturesTrackpadLabel: "Trackpad swipe",
			gesturesTrackpadHint: "Two fingers to the right open the sidebar, two fingers to the left close it. The next swipe does not wait out the previous flick or a vertical scroll. An ordinary vertical scroll of the chat is not cancelled.",
			gesturesBackLabel: "Back inside the app",
			gesturesBackHint: "In an installed app, or in a phone browser, Back undoes each step — the panel, a chat, a Settings section — and leaves the app only from the first screen. A wide browser tab and the Desktop window keep the ordinary Back.",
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
			telegramEchoHint: "Присылать сюда ваши собственные сообщения и финальный ответ каждого хода. Зеркалятся только чаты, привязанные к Telegram; настройка действует со следующего сообщения.",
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
			gesturesTrackpadLabel: "Свайп на тачпаде",
			gesturesTrackpadHint: "Два пальца вправо открывают боковую панель, два пальца влево закрывают её. Следующий свайп не ждёт, пока затихнет предыдущий взмах или вертикальная прокрутка. Обычная вертикальная прокрутка чата не отменяется.",
			gesturesBackLabel: "«Назад» внутри приложения",
			gesturesBackHint: "В установленном приложении и в браузере телефона «Назад» отменяет каждый шаг — панель, чат, раздел настроек — и выходит из приложения только с первого экрана. Широкая вкладка и окно Desktop оставляют обычный «Назад».",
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
			return postJson(OAUTH_ROUTE, body);
		}

		/**
		 * The five gesture switches, and nothing else.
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
		 * The five switches, in the order the card and the Host both store them.
		 *
		 * Absent means on: these gestures are how a phone reaches the chat list,
		 * and a missing record must not take that away. Only an explicit `false`
		 * turns one off.
		 */
		const GESTURE_FLAG_KEYS = ["edgeSwipe", "swipeAnywhere", "trackpadSwipe", "backInApp", "settingsSwipe"];

		/** Copy for each switch: the label key, then the hint key. */
		const GESTURE_TEXT = {
			edgeSwipe: ["gesturesEdgeLabel", "gesturesEdgeHint"],
			swipeAnywhere: ["gesturesAnywhereLabel", "gesturesAnywhereHint"],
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
		 * @returns the five flags, each a boolean.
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

		/** @param {object | null | undefined} doc @param {object | null | undefined} target */
		function gestureOverlayActive(doc, target) {
			if (settingsRoot(doc) != null) return true;
			const seen = new Set();
			for (let current = target; current != null; current = parentOf(current)) {
				if (seen.has(current)) return false;
				seen.add(current);
				if (isGestureOverlayNode(current)) return true;
			}
			if (doc != null && typeof doc.querySelectorAll === "function") {
				try {
					for (const node of doc.querySelectorAll(OVERLAY_SELECTOR)) {
						if (node?.isConnected === false) continue;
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
		 * Whether the sidebar column is shut.
		 *
		 * AppFrame in DSH 0.2.3-alpha.2 (`packages/client/ui-layout/src/client/AppFrame.tsx`)
		 * sets `data-sidebar-collapsed` on the frame only while the column is
		 * shut, and `data-sidebar-drawer` on that same frame only below 768px.
		 * There is no `data-sidebar` attribute. An open column is the frame
		 * that owns `[data-rightbar-col]` and does not carry the collapsed
		 * flag. No frame at all is `undefined`: guessing would toggle the
		 * wrong way.
		 *
		 * @param {Document | object | null | undefined} doc
		 * @returns {boolean | undefined}
		 */
		function sidebarShut(doc) {
			if (doc == null || typeof doc.querySelector !== "function") return undefined;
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
		function installMenuTouch(ctx, view, edge) {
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
		function installMenuWheel(ctx, view) {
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
		function installPanelEdgeSwipe(ctx, view) {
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

		/**
		 * Overlay Back (§5.1–5.2): one history stub per open overlay at the
		 * current navigation place. Returns hooks for {@link installBackInApp}.
		 *
		 * @param {object} ctx
		 * @param {object} view
		 * @param {{ placeRef: { current: object }, pushOverlay: Function, restoring: () => boolean }} hooks
		 */
		function installOverlayBack(ctx, view, hooks) {
			const doc = view.document;
			const win = view.window;
			const root = doc?.documentElement;
			const history = view.history;
			const noop = {
				tryConsumePop: () => false,
				isSwallowing: () => false,
				deferNavPush: () => {},
				noteSeq: () => {},
				stop: () => {},
			};
			if (root == null || typeof win?.MutationObserver !== "function") return noop;
			let overlayMarks = 0;
			let swallow = 0;
			let swallowStarted = 0;
			let swallowTimer = null;
			/** @type {object | null} */
			let pendingNavPush = null;
			/** @type {Array<{ seenAt: number, node: object }>} */
			const pendingOverlays = [];
			const tracked = new Set();
			let lastDomCount = 0;
			let expectSeq = Number(history?.state?.seq ?? 0);
			let rafPending = 0;
			let escapePasses = 0;
			let stubUsedReplace = false;
			let popHandledOverlayClose = 0;
			let dockedShellNavPeel = false;
			let dockedPeelArm = 0;
			const preExistingOverlays = new Set();
			const isDockedPickerShell = (node) => {
				if (node == null) return false;
				const role = typeof node.getAttribute === "function" ? node.getAttribute("role") : null;
				const modal = typeof node.getAttribute === "function" ? node.getAttribute("aria-modal") : null;
				if (role !== "dialog" || modal === "true") return false;
				return typeof node.querySelector === "function" && node.querySelector('[role="listbox"]') != null;
			};
			const OVERLAY_ATTRS = ["role", "aria-modal", "data-menu-popup", "data-model-menu", "data-trigger-menu", "data-shortcut-modal"];
			const domNodes = () => topLevelGestureOverlays(doc);
			const domCount = () => domNodes().length;
			const activatedAt = () => Number(hooks.getActivatedAt?.() ?? 0);
			const mayRecordOverlay = (seenAt) => {
				if (activationOf(view) === false) return false;
				return seenAt - activatedAt() <= 1500;
			};
			const clearSwallowTimer = () => {
				if (swallowTimer != null) {
					clearInterval(swallowTimer);
					swallowTimer = null;
				}
			};
			const scheduleSwallowDecay = () => {
				if (swallow <= 0) {
					clearSwallowTimer();
					return;
				}
				if (swallowTimer != null) return;
				swallowTimer = setInterval(() => {
					if (swallow <= 0) {
						clearSwallowTimer();
						flushAfterSwallow();
						return;
					}
					// Swallow cannot outlive real overlay dismissal: after 5s we drop the
					// guard so a stuck history entry cannot block navigation forever.
					if (Date.now() - swallowStarted >= 5000) {
						swallow = 0;
						clearSwallowTimer();
						pendingOverlays.length = 0;
						flushAfterSwallow({ skipOverlays: true });
						return;
					}
					swallow -= 1;
					if (swallow <= 0) {
						clearSwallowTimer();
						flushAfterSwallow();
					}
				}, 1000);
			};
			const bumpSwallow = (by = 1) => {
				swallow += by;
				if (swallowStarted === 0) swallowStarted = Date.now();
				scheduleSwallowDecay();
			};
			const isSwallowing = () => swallow > 0;
			const isMenuOverlay = (node) => {
				if (node == null) return false;
				if (typeof node.getAttribute === "function" && node.getAttribute("data-menu-popup") != null) return true;
				return typeof node.getAttribute === "function" && node.getAttribute("data-model-menu") != null;
			};
			const pushStub = (seenAt, depth, node) => {
				stubUsedReplace = false;
				hooks.pushOverlayStub?.(depth ?? overlayMarks + 1, seenAt);
				overlayMarks += 1;
			};
			const flushAfterSwallow = (opts) => {
				swallowStarted = 0;
				if (hooks.restoring?.() === true) return;
				if (pendingNavPush != null) {
					const next = pendingNavPush;
					pendingNavPush = null;
					hooks.pushNav?.(next);
				}
				if (opts?.skipOverlays === true) {
					return;
				}
				const queue = pendingOverlays.slice();
				pendingOverlays.length = 0;
				for (const item of queue) {
					if (!item.node?.isConnected) continue;
					if (!tracked.has(item.node)) tracked.add(item.node);
					pushStub(item.seenAt, overlayMarks + 1, item.node);
				}
			};
			const queueOverlayOpen = (node, seenAt) => {
				if (tracked.has(node)) return;
				if (!mayRecordOverlay(seenAt)) return;
				tracked.add(node);
				if (isSwallowing() || hooks.restoring?.() === true) {
					pendingOverlays.push({ seenAt, node });
					return;
				}
				pushStub(seenAt, overlayMarks + 1, node);
			};
			const onOverlayClosed = (closed) => {
				const k = Math.max(1, Number(closed) || 1);
				setTimeout(() => {
					if (hooks.restoring?.() === true) return;
					if (popHandledOverlayClose > 0) {
						popHandledOverlayClose = Math.max(0, popHandledOverlayClose - k);
						overlayMarks = Math.max(0, overlayMarks - k);
						return;
					}
					const nowPlace = hooks.readPlace?.();
					const stubPlace = hooks.placeRef?.current;
					if (stubUsedReplace) {
						stubUsedReplace = false;
						if (nowPlace != null) hooks.replaceTopNav?.(nowPlace);
						overlayMarks = Math.max(0, overlayMarks - k);
						return;
					}
					if (nowPlace != null && stubPlace != null && typeof hooks.samePlace === "function"
						&& !hooks.samePlace(stubPlace, nowPlace)) {
						hooks.replaceTopNav?.(nowPlace);
						overlayMarks = Math.max(0, overlayMarks - k);
						return;
					}
					bumpSwallow(1);
					if (typeof history?.go === "function") {
						try {
							history.go(-k);
						} catch {
							// The host may not implement go.
						}
					}
					overlayMarks = Math.max(0, overlayMarks - k);
				}, 0);
			};
			const closeOverlayEscape = () => {
				const nodes = domNodes();
				const top = nodes.length > 0 ? nodes[nodes.length - 1] : null;
				let target = doc?.activeElement ?? null;
				if (top != null && target != null) {
					let inside = false;
					for (let node = target; node != null; node = parentOf(node)) {
						if (node === top) {
							inside = true;
							break;
						}
					}
					if (!inside) target = top;
				} else if (top != null) {
					target = top;
				}
				const ViewEvent = doc.defaultView?.KeyboardEvent ?? globalThis.KeyboardEvent;
				const before = domCount();
				for (let i = 0; i < 3 && domCount() >= before && domCount() > 0; i += 1) {
					const event = typeof ViewEvent === "function"
						? new ViewEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
						: { type: "keydown", key: "Escape", isTrusted: false, bubbles: true };
					if (target != null && typeof target.dispatchEvent === "function") target.dispatchEvent(event);
					else if (typeof doc.dispatchEvent === "function") doc.dispatchEvent(event);
					escapePasses += 1;
					if (domCount() < before) break;
				}
				if (typeof win.requestAnimationFrame === "function") {
					win.requestAnimationFrame(() => {
						const after = domCount();
						if (after < lastDomCount) onOverlayClosed(lastDomCount - after);
						else {
							const nodes = domNodes();
							if (nodes.length > 0 && nodes.every(isDockedPickerShell)) {
								dockedShellNavPeel = true;
							}
						}
						lastDomCount = after;
					});
				}
			};
			const reconcile = () => {
				const nodes = domNodes();
				const count = nodes.length;
				const seenAt = Date.now();
				if (count > lastDomCount) {
					for (const node of nodes) {
						if (preExistingOverlays.has(node) && !tracked.has(node)) continue;
						queueOverlayOpen(node, seenAt);
					}
				} else if (count < lastDomCount) {
					for (const node of [...tracked]) {
						if (!node.isConnected) tracked.delete(node);
					}
					onOverlayClosed(lastDomCount - count);
				}
				if (count === 0) {
					dockedShellNavPeel = false;
					dockedPeelArm += 1;
				}
				lastDomCount = count;
			};
			const scheduleReconcile = () => {
				if (typeof win.requestAnimationFrame !== "function") {
					reconcile();
					return;
				}
				if (rafPending) return;
				rafPending = 1;
				win.requestAnimationFrame(() => {
					rafPending = 0;
					reconcile();
				});
			};
			const observer = new win.MutationObserver((records) => {
				let relevant = records.length === 0;
				for (const record of records) {
					if (record.type === "childList") {
						relevant = true;
						break;
					}
					if (record.type === "attributes" && OVERLAY_ATTRS.includes(record.attributeName)) {
						relevant = true;
						break;
					}
				}
				if (relevant) scheduleReconcile();
			});
			try {
				observer.observe(root, {
					childList: true,
					subtree: true,
					attributes: true,
					attributeFilter: OVERLAY_ATTRS,
				});
			} catch {
				return noop;
			}
			for (const node of domNodes()) {
				if (isDockedPickerShell(node)) preExistingOverlays.add(node);
			}
			scheduleReconcile();
			const capture = { capture: true, passive: false };
			const swallowKeys = (event) => {
				if (!isSwallowing()) return;
				const key = event?.key;
				// Browser shortcuts (Ctrl/Meta) must stay swallowed so Back does not
				// reach the page while history and overlay state are inconsistent.
				if (key != null && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;
				if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
				if (typeof event.preventDefault === "function") event.preventDefault();
			};
			const stopKeys = listen(win, "keydown", swallowKeys, capture);
			const tryConsumePop = (arrived, meta) => {
				const forward = meta?.forward === true;
				if (arrived?.ma === "overlay" && forward) {
					bumpSwallow(1);
					try {
						history?.back?.();
					} catch {
						// ignore
					}
					return true;
				}
				if (swallow > 0) {
					if (arrived?.place != null) {
						hooks.setPlace?.(arrived.place);
						hooks.placeRef.current = arrived.place;
					}
					swallow = Math.max(0, swallow - 1);
					if (swallow <= 0) {
						clearSwallowTimer();
						flushAfterSwallow();
					}
					return true;
				}
				const hasOpenOverlay = domCount() > 0 || overlayMarks > 0;
				if (arrived?.ma === "overlay") {
					if (overlayMarks > 0) overlayMarks -= 1;
					popHandledOverlayClose += 1;
					closeOverlayEscape();
					return true;
				}
				if (!forward && hasOpenOverlay) {
					if (overlayMarks > 0) {
						overlayMarks -= 1;
						popHandledOverlayClose += 1;
						closeOverlayEscape();
						bumpSwallow(1);
						return true;
					}
					closeOverlayEscape();
					const remain = domNodes();
					const dockedOnly = remain.length > 0 && remain.every(isDockedPickerShell);
					if (dockedOnly) {
						if (dockedShellNavPeel) {
							dockedShellNavPeel = false;
							return false;
						}
						const peelArm = ++dockedPeelArm;
						const queue = typeof queueMicrotask === "function" ? queueMicrotask : (fn) => setTimeout(fn, 0);
						queue(() => {
							queue(() => {
								if (peelArm !== dockedPeelArm) return;
								if (domCount() > 0) dockedShellNavPeel = true;
							});
						});
						popHandledOverlayClose += 1;
						bumpSwallow(1);
						try {
							history?.forward?.();
						} catch {
							// The host may not implement forward.
						}
						return true;
					}
					popHandledOverlayClose += 1;
					bumpSwallow(1);
					try {
						history?.forward?.();
					} catch {
						// ignore
					}
					return true;
				}
				return false;
			};
			return {
				tryConsumePop,
				isSwallowing,
				deferNavPush: (place) => { pendingNavPush = place; },
				noteSeq: (seq) => { expectSeq = Number(seq) || expectSeq; },
				overlayMarks: () => overlayMarks,
				escapePasses: () => escapePasses,
				stop: () => {
					observer.disconnect();
					stopKeys();
					clearSwallowTimer();
					overlayMarks = 0;
					swallow = 0;
					dockedShellNavPeel = false;
					dockedPeelArm += 1;
					pendingOverlays.length = 0;
					tracked.clear();
				},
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

		/**
		 * The plugin page's own back control, one level at a time.
		 *
		 * A package, a row and an item each render a crumb as the first button of
		 * `[data-window-drag]`. The "more" list does the same. The plugin list's
		 * header is also a drag bar, but it contains `[data-plugin-header-part]`,
		 * so it is not a back control. Detail wins over the more-list header when
		 * both are on screen.
		 *
		 * @param {Document | object | null | undefined} doc
		 */
		function pluginPageBackButton(doc) {
			if (doc == null || typeof doc.querySelector !== "function") return null;
			const buttonIn = (scope) => {
				if (scope == null || scope.isConnected === false || typeof scope.querySelector !== "function") return null;
				if (scope.querySelector("[data-plugin-header-part]") != null) return null;
				const button = scope.querySelector("button");
				if (button == null || typeof button.click !== "function") return null;
				return button;
			};
			for (const sel of ["[data-plugin-row-detail]", "[data-plugin-item-detail]", "[data-plugin-detail]"]) {
				const root = doc.querySelector(sel);
				if (root == null || root.isConnected === false) continue;
				const bar = typeof root.querySelector === "function" ? root.querySelector("[data-window-drag]") : null;
				const button = buttonIn(bar ?? root);
				if (button != null) return button;
			}
			if (typeof doc.querySelectorAll !== "function") return null;
			let bars;
			try {
				bars = doc.querySelectorAll("[data-plugin-panel] [data-window-drag]");
			} catch {
				return null;
			}
			for (const bar of bars) {
				const button = buttonIn(bar);
				if (button != null) return button;
			}
			return null;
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

		/**
		 * Put the main view back on `sessionId`.
		 *
		 * An id goes through `uiWorkspace.openSession`. No id is the start
		 * screen: the workspace service drops that view with `clearMain`, the
		 * same call it uses when a new session has nowhere to open. A shell
		 * without that method keeps the chat.
		 *
		 * @param {object | null | undefined} ctx
		 * @param {string | null} sessionId
		 */
		function showSession(ctx, sessionId) {
			const workspace = serviceOf(ctx, "uiWorkspace");
			if (workspace == null) return;
			const run = sessionId ? workspace.openSession : workspace.clearMain;
			if (typeof run !== "function") return;
			try {
				run.call(workspace, sessionId);
			} catch {
				// The shell refused. The rest of the step still applies.
			}
		}

		/**
		 * Click the Settings section `id` names. `plugins` is not in the walk,
		 * so Back cannot land on it.
		 *
		 * @param {object | null | undefined} ctx
		 * @param {Document | object | null | undefined} doc
		 * @param {string} id
		 */
		function activateSettingsSection(ctx, doc, id) {
			const buttons = collectSettingsButtons(doc);
			const rows = settingsSectionRows(ctx);
			const walk = settingsWalk(buttons, rows);
			if (walk == null || walk.length === 0) return;
			let index = -1;
			if (rows == null) {
				index = Number(id);
			} else {
				const ids = [];
				for (const row of rows) {
					if (row?.id === PLUGINS_SECTION_ID) continue;
					ids.push(row.id);
				}
				index = ids.indexOf(id);
			}
			if (!Number.isInteger(index) || index < 0 || index >= walk.length) return;
			const button = walk[index];
			if (typeof button?.click === "function") button.click();
		}

		/**
		 * Make the screen match a place Back landed on. Each part is applied
		 * only when it differs, so a step that changed one thing does not
		 * toggle the others.
		 *
		 * @param {object | null | undefined} ctx
		 * @param {object | null | undefined} view
		 * @param {object | null | undefined} target
		 */
		function applyNavigationPlace(ctx, view, target, opts) {
			if (target == null || typeof target !== "object") return;
			const sidebarRightSnap = sidebarRightOf(ctx);
			const gen = opts?.restoreGen;
			const after = typeof opts?.after === "function" ? opts.after : null;
			const runFinish = () => {
				if (gen != null && gen !== opts?.generation) return;
				if (typeof after !== "function") return;
				const fresh = readNavigationPlace(ctx, view);
				let merged = fresh;
				const missingRight = sidebarRightSnap == null;
				if (missingRight && target.rightbar != null && target.rightbar !== "none") {
					merged = {
						...fresh,
						rightbar: target.rightbar,
						rightbarTab: target.rightbarTab ?? fresh.rightbarTab ?? null,
					};
				}
				after(merged);
				if (typeof opts?.onRestoreEnd === "function") opts.onRestoreEnd();
			};
			const now = readNavigationPlace(ctx, view);
			if (now.session !== target.session) showSession(ctx, target.session ?? null);
			if (now.panelId !== target.panelId) {
				const layout = serviceOf(ctx, "layout");
				if (typeof layout?.selectPanel === "function") {
					const next = target.panelId == null || target.panelId === "open" ? null : target.panelId;
					const closing = target.panelId == null && now.panelId != null;
					const opening = target.panelId != null && target.panelId !== "open";
					if (closing || opening) {
						try {
							layout.selectPanel(opening ? next : null);
						} catch {
							// An id the shell does not know is left as it is.
						}
					}
				}
			}
			if (now.panel !== target.panel && now.panel !== "unknown" && target.panel !== "unknown") {
				toggleSidebar(ctx);
			}
			if (now.settings !== target.settings) {
				if (target.settings == null) closeSettings(view?.document);
				else activateSettingsSection(ctx, view?.document, target.settings);
			}
			if (now.rightbar !== target.rightbar || !sameRightbarTab(now.rightbarTab, target.rightbarTab)) {
				const missingRight = sidebarRightSnap == null;
				if (!(missingRight && target.rightbar === "none")) applyRightbarPlace(ctx, target);
				let rightRetry = 0;
				const retryRight = () => {
					if (rightRetry >= 4) return;
					rightRetry += 1;
					if (sidebarRightOf(ctx) == null) {
						setTimeout(retryRight, 250);
						return;
					}
					const screenNow = readNavigationPlace(ctx, view);
					if (screenNow.rightbar === target.rightbar && sameRightbarTab(screenNow.rightbarTab, target.rightbarTab)) return;
					applyRightbarPlace(ctx, target);
				};
				if (missingRight && target.rightbar != null && target.rightbar !== "none") {
					setTimeout(retryRight, 250);
				}
			}
			const mounted = sidebarRightSnap?.mounted;
			const onMountedWait = typeof opts?.onMountedWait === "function" ? opts.onMountedWait : null;
			if (mounted != null && typeof mounted.subscribe === "function" && target.rightbar !== "none") {
				let seen = false;
				let mountWaitTimer = null;
				try {
					let unsubscribe = () => {};
					unsubscribe = mounted.subscribe(() => {
						if (seen) return;
						seen = true;
						if (mountWaitTimer != null) {
							clearTimeout(mountWaitTimer);
							mountWaitTimer = null;
						}
						unsubscribe();
						if (onMountedWait != null) onMountedWait(null);
						queueMicrotask(runFinish);
					});
					if (seen) unsubscribe();
					else if (onMountedWait != null) onMountedWait(unsubscribe);
					mountWaitTimer = setTimeout(() => {
						mountWaitTimer = null;
						if (seen) return;
						seen = true;
						unsubscribe();
						if (onMountedWait != null) onMountedWait(null);
						queueMicrotask(runFinish);
					}, 1000);
				} catch {
					queueMicrotask(runFinish);
				}
			} else {
				queueMicrotask(runFinish);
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

		/**
		 * In-app Back. Installed only for an installed app or a phone tab:
		 * Electron and a wide tab keep the browser's Back.
		 *
		 * Each screen the user reaches is one history entry at the current
		 * URL: the panel opening or closing, a chat, another panel, a Settings
		 * section. The entry that was current when this was installed is the
		 * first screen, labeled in place so it does not add a step. Back
		 * restores the entry it lands on and does not push — pushing from
		 * inside `popstate` is the case the browser drops. The Back after the
		 * first screen leaves the app. Forward restores the later entry and
		 * does not add one either.
		 *
		 * A click is read on the way back up, after the shell has applied it.
		 * `pointerdown` only notes the time, so a session list that updates in
		 * the same turn can still record the step. A gesture records when the
		 * decision has fired. Its own wheel or touch is the trusted event:
		 * a wheel does not start `navigator.userActivation`, so a swipe a few
		 * seconds after the last click is still a step, and a scripted event
		 * is not. The shell paints the section and the panel after this
		 * handler returns, so the place is read again on the microtask and on
		 * the next turn; the same screen twice is still one step. Back clears
		 * the note: a store that publishes afterwards must not push, or it
		 * would drop the entries Forward still has.
		 *
		 * @param {object} ctx
		 * @param {object} view
		 */
		function installBackInApp(ctx, view) {
			const env = detectEnv(readEnvFacts(view));
			if (env === "electron" || env === "tab-wide") return () => {};
			const history = view.history;
			let place = readNavigationPlace(ctx, view);
			let restoring = false;
			let activatedAt = 0;
			const installedAt = Date.now();
			let sidebarProbeLogged = false;
			let sidebarPollTimer = null;
			let sidebarPollStopped = false;
			const logSidebarProbe = (service) => {
				if (sidebarProbeLogged) return;
				sidebarProbeLogged = true;
				const appearedAfterMs = Date.now() - installedAt;
				let expanded = false;
				try {
					expanded = service.isExpanded() === true;
				} catch {
					expanded = false;
				}
				console.info("[mobile-access] sidebarRight", {
					appearedAfterMs,
					isExpanded: typeof service.isExpanded === "function",
					toggleExpanded: typeof service.toggleExpanded === "function",
					active: typeof service.active === "function",
					focus: typeof service.focus === "function",
					mounted: typeof service.mounted?.getSnapshot === "function",
					isExpandedNow: expanded,
				});
			};
			const syncPlaceAfterSidebar = () => {
				if (disposed || restoring) return;
				const service = sidebarRightOf(ctx);
				if (service == null) return;
				const histPlace = history?.state?.ma === "nav" ? history.state.place : null;
				const snap = histPlace ?? placeRef.current;
				const screen = readNavigationPlace(ctx, view);
				if (snap != null && snap.rightbar === "open" && screen.rightbar !== "open") {
					applyRightbarPlace(ctx, snap);
				}
				const next = readNavigationPlace(ctx, view);
				remember(next, "replaceState", "nav", { preserveSeq: true });
				logSidebarProbe(service);
			};
			const SIDEBAR_POLL_MS = 250;
			const SIDEBAR_POLL_MAX_MS = 15000;
			const pollSidebar = () => {
				if (disposed || sidebarPollStopped) return;
				if (sidebarRightOf(ctx) != null) {
					syncPlaceAfterSidebar();
					sidebarPollStopped = true;
					if (sidebarPollTimer != null) clearInterval(sidebarPollTimer);
					return;
				}
				if (Date.now() - installedAt >= SIDEBAR_POLL_MAX_MS) {
					sidebarPollStopped = true;
					if (sidebarPollTimer != null) clearInterval(sidebarPollTimer);
					if (!sidebarProbeLogged) {
						sidebarProbeLogged = true;
						console.info("[mobile-access] sidebarRight: none after 15000 ms");
					}
				}
			};
			sidebarPollTimer = setInterval(pollSidebar, SIDEBAR_POLL_MS);
			const placeRef = { current: place };
			let histSeq = Number(history?.state?.seq ?? 0);
			let curSeq = histSeq;
			let historyIndex = Number(history?.index ?? 0);
			const remember = (next, method, ma = "nav", extra = {}) => {
				const fn = history?.[method];
				if (typeof fn !== "function") return;
				const preserveSeq = extra.preserveSeq === true;
				if (!preserveSeq) histSeq += 1;
				const payloadPlace = ma === "nav" ? next : placeRef.current;
				const payload = { ma, place: payloadPlace, seq: histSeq };
				if (ma === "overlay") payload.depth = extra.depth ?? 1;
				try {
					fn.call(history, payload, "", view.location?.href ?? "");
					if (ma === "nav") {
						place = next;
						placeRef.current = next;
					}
					overlayBack.noteSeq(histSeq);
					curSeq = Number(history?.state?.seq ?? histSeq);
					if (method === "pushState") historyIndex += 1;
					else if (typeof history?.index === "number") historyIndex = history.index;
				} catch {
					// The browser refused the entry. The screen stays, and the
					// next Back is the browser's.
				}
			};
			const pushNavIfAllowed = (next, method = "pushState") => {
				if (overlayBack.isSwallowing()) {
					overlayBack.deferNavPush(next);
					return;
				}
				remember(next, method);
			};
			const overlayBack = installOverlayBack(ctx, view, {
				placeRef,
				restoring: () => restoring,
				getActivatedAt: () => activatedAt,
				readPlace: () => readNavigationPlace(ctx, view),
				samePlace: sameNavigationPlace,
				setPlace: (next) => { place = next; placeRef.current = next; },
				pushNav: (next) => remember(next, "pushState"),
				pushOverlayStub: (depth) => remember(placeRef.current, "pushState", "overlay", { depth }),
				replaceOverlayStub: (depth) => remember(placeRef.current, "replaceState", "overlay", { depth }),
				replaceTopNav: (next) => remember(next, "replaceState"),
			});
			const stored = history?.state;
			if (!(stored?.ma === "nav" && sameNavigationPlace(stored.place, place))) remember(place, "replaceState");
			let restoreGen = 0;
			let pendingRestoreMountStop = null;
			const dropPendingRestoreMount = () => {
				if (typeof pendingRestoreMountStop !== "function") return;
				const stop = pendingRestoreMountStop;
				pendingRestoreMountStop = null;
				try {
					stop();
				} catch {
					// The service may refuse to unsubscribe.
				}
			};
			let disposed = false;
			let pluginBackUndo = 0;
			const timers = [];
			const commit = (event) => {
				if (restoring) return;
				if (!shouldArm({ env, flagOn: true, event, activationActive: activationOf(view) })) return;
				activatedAt = Date.now();
				const read = () => {
					if (disposed || restoring) return;
					if (!(Date.now() - activatedAt <= 1500)) return;
					const next = readNavigationPlace(ctx, view);
					if (sameNavigationPlace(next, place)) return;
					pushNavIfAllowed(next);
				};
				if (event?.type === "click") {
					read();
					queueMicrotask(read);
					timers.push(setTimeout(read, 0));
					return;
				}
				read();
			};
			const note = (event) => {
				if (event?.isTrusted !== true) return;
				if (activationOf(view) === false) return;
				if (event.type === "keydown" && event.key === "Escape") return;
				activatedAt = Date.now();
			};
			const onStore = () => {
				if (restoring) return;
				if (activationOf(view) === false) return;
				if (!(Date.now() - activatedAt <= 1500)) return;
				const next = readNavigationPlace(ctx, view);
				if (sameNavigationPlace(next, place)) return;
				pushNavIfAllowed(next);
			};
			const onGesture = (event) => {
				if (disposed || restoring) return;
				// Trust the wheel or touch that fired the gesture. userActivation
				// stays false for a wheel, including seconds after the last click.
				if (event?.isTrusted !== true) return;
				activatedAt = Date.now();
				const read = () => {
					if (disposed || restoring) return;
					// Back zeroes the note. A read that was already queued must
					// not push the screen it lands on, or it would cut off Forward.
					if (!(Date.now() - activatedAt <= 1500)) return;
					const next = readNavigationPlace(ctx, view);
					if (sameNavigationPlace(next, place)) return;
					pushNavIfAllowed(next);
				};
				// The shell's own click applies at once in tests. React paints
				// data-sidebar-collapsed and aria-current after this handler:
				// a microtask for a discrete flush, a timer for the scheduler.
				read();
				queueMicrotask(read);
				timers.push(setTimeout(read, 0));
			};
			onUserGesture = onGesture;
			const onPop = (event) => {
				const arrived = event?.state ?? history?.state;
				const hasBrowserIndex = typeof history?.index === "number";
				const indexNow = hasBrowserIndex ? Number(history.index) : historyIndex;
				const forward = hasBrowserIndex
					? indexNow > historyIndex
					: (typeof arrived?.seq === "number" && arrived.seq > curSeq);
				if (pluginBackUndo > 0) {
					pluginBackUndo -= 1;
					if (hasBrowserIndex) historyIndex = indexNow;
					else historyIndex += 1;
					if (typeof arrived?.seq === "number") curSeq = Number(arrived.seq);
					return;
				}
				if (hasBrowserIndex) historyIndex = indexNow;
				else if (forward) historyIndex += 1;
				else historyIndex = Math.max(0, historyIndex - 1);
				if (overlayBack.tryConsumePop(arrived, { forward })) {
					if (typeof arrived?.seq === "number") curSeq = Number(arrived.seq);
					return;
				}
				if (!forward) {
					const pageBack = pluginPageBackButton(view.document);
					if (pageBack != null && typeof history?.forward === "function") {
						let pressed = false;
						try {
							pageBack.click();
							pressed = true;
						} catch {
							// The page refused. The history step below still applies.
						}
						if (pressed) {
							pluginBackUndo += 1;
							try {
								history.forward();
							} catch {
								pluginBackUndo -= 1;
							}
							return;
						}
					}
				}
				if (arrived?.ma !== "nav" || arrived.place == null) return;
				dropPendingRestoreMount();
				const gen = restoreGen + 1;
				restoreGen = gen;
				restoring = true;
				// The tap that led here is over. A store notification that
				// arrives after this, still inside that tap's moment, would
				// push whatever place it saw and cut off Forward.
				activatedAt = 0;
				try {
					applyNavigationPlace(ctx, view, arrived.place, {
						restoreGen: gen,
						generation: gen,
						onMountedWait: (stop) => {
							pendingRestoreMountStop = stop;
						},
						onRestoreEnd: () => {
							restoring = false;
						},
						after: (fresh) => {
							if (gen !== restoreGen || disposed) return;
							place = fresh;
							remember(fresh, "replaceState");
						},
					});
					place = arrived.place;
					// Snap placeRef before mounted restore; after() → remember() keeps place === placeRef.current.
					placeRef.current = arrived.place;
					if (typeof arrived?.seq === "number") curSeq = Number(arrived.seq);
				} catch {
					restoring = false;
				}
			};
			const win = view.window;
			const capture = { capture: true, passive: true };
			const onTabChip = (event) => {
				const target = event?.target;
				if (target == null || typeof target.closest !== "function") return;
				if (target.closest('[role="tab"][data-dockkit-tab]') == null) return;
				if (event?.isTrusted !== true) return;
				activatedAt = Date.now();
				const read = () => {
					if (disposed || restoring) return;
					if (!(Date.now() - activatedAt <= 1500)) return;
					const next = readNavigationPlace(ctx, view);
					if (sameNavigationPlace(next, place)) return;
					pushNavIfAllowed(next);
				};
				queueMicrotask(read);
				timers.push(setTimeout(read, 0));
			};
			const stops = [
				listen(win, "pointerdown", note, capture),
				listen(win, "mousedown", note, capture),
				listen(win, "touchstart", note, capture),
				listen(win, "keydown", note, capture),
				listen(win, "keydown", commit),
				listen(win, "keyup", commit),
				listen(win, "click", commit),
				listen(win, "click", onTabChip, capture),
				listen(win, "pointerup", commit),
				listen(win, "touchend", commit),
				listen(win, "popstate", onPop),
				overlayBack.stop,
			];
			const watch = (source) => {
				if (typeof source?.subscribe !== "function") return;
				try {
					const stop = source.subscribe(onStore);
					if (typeof stop === "function") stops.push(stop);
				} catch {
					// A store that refuses a listener just does not extend the step.
				}
			};
			watch(serviceOf(ctx, "sessions")?.list);
			watch(serviceOf(ctx, "layout")?.panelInfo);
			return () => {
				disposed = true;
				dropPendingRestoreMount();
				sidebarPollStopped = true;
				if (sidebarPollTimer != null) clearInterval(sidebarPollTimer);
				if (onUserGesture === onGesture) onUserGesture = null;
				for (const timer of timers) clearTimeout(timer);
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
				if (current.edgeSwipe === true && current.swipeAnywhere !== true) {
					stops.push(installPanelEdgeSwipe(ctx, view));
				} else if (current.swipeAnywhere === true) {
					stops.push(installMenuTouch(ctx, view, current.edgeSwipe === true));
				}
				if (current.trackpadSwipe === true) {
					stops.push(installMenuWheel(ctx, view));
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
		 */
		function AnswerNotifier({ useSessions, openSession, t }) {
			const list = useSessions((snapshot) => snapshot);
			const seen = React.useRef(new Map());
			// A notification held back for its preview, keyed by chat, with the timer
			// and the sender that will still announce it if the preview never lands.
			const pending = React.useRef(new Map());
			const latest = React.useRef(list);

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
					// A chat the user is actually looking at needs no announcement.
					const watching = document.visibilityState === "visible" && document.hasFocus() && (row.retainedBy?.mainView ?? 0) > 0;
					if (watching) continue;
					const title = typeof row.displayTitle === "string" && row.displayTitle !== "" ? row.displayTitle : t("notifyUntitled");
					// The chat name alone does not say what arrived; the opening words of
					// the answer do, and the fallback covers a turn with no text at all.
					const send = (preview) => {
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
			}, [list, openSession, t]);

			return null;
		}

		/**
		 * The download link for one file, as a URL the browser can save from.
		 *
		 * The Host serves any absolute path it can read on `api/file`, authenticating
		 * the request by the same browser session that loaded this page. Building the
		 * URL here rather than fetching the bytes means a large file is streamed by
		 * the browser instead of passing through a fetch and a blob, and the phone
		 * gets it in its own download manager.
		 *
		 * The shape of the URL is the Host's, so it is repeated rather than invented:
		 * `/` or a drive letter makes a path absolute, a network prefix and control
		 * characters are refused there, and a base that is neither HTTP(S) nor the
		 * Desktop scheme has no route to answer.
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
				return new URL(`api/file?path=${encodeURIComponent(absolutePath)}`, base).href;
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
		 * The five gesture switches. Drawn like the mirror row — a dot, the state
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
		 * Services this browser module registers into.
		 *
		 * `layout` is the shell's own controller: it owns the phone drawer, so the edge
		 * swipe asks it to toggle instead of moving layout state by hand. Declaring it
		 * changes nothing about when this plugin mounts — the `shell.overlay` slot it
		 * already registers into is published by that same bundle, so the shell is here
		 * in any composition that can mount this plugin at all.
		 */
		const inject = ["slots", "locale", "connection", "layout"];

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
				}),
			}, AnswerNotifierSeat));
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
