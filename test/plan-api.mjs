import { readFile } from 'node:fs/promises'

export async function loadClientApi (source) {
  const drawerStart = source.indexOf('const DRAWER_EDGE_PX')
  const drawerEnd = source.indexOf('/**\n\t\t * True inside the Desktop window')
  const pureStart = source.indexOf('/* gestures:pure */')
  const pureEnd = source.indexOf('/* gestures:pure-end */')
  if (drawerStart < 0 || drawerEnd < drawerStart || pureStart < drawerEnd || pureEnd < pureStart) {
    throw new Error('gesture slice not found in client.js')
  }
  const names = [
    'classifyTouch', 'classifyWheel', 'scrollableAncestor', 'detectEnv', 'shouldArm',
    'isActivatingEvent', 'nextSettingsSection', 'applySettingsSwipe', 'installNavigationGestures',
    'isIosSafariTab', 'normalizeGestureFlags', 'GESTURE_FLAG_KEYS', 'sidebarShut',
    'panelSwipeAction', 'corePanelAction', 'readPanelGestureState', 'executePanelAction', 'toggleRightExpanded',
    'leaveToSystemForward', 'gestureOverlayActive', 'countGestureOverlays', 'inGuaranteedCloseStrip',
    'sameNavigationPlace', 'readNavigationPlace', 'resolveView',
  ]
  return new Function(`${source.slice(drawerStart, drawerEnd)}\n${source.slice(pureStart, pureEnd)}
const __out = {};
for (const __name of ${JSON.stringify(names)}) {
  try {
    const __v = eval(__name);
    if (__v !== undefined) __out[__name] = __v;
  } catch {}
}
return __out;`)()
}

export async function loadBranchApi () {
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  return loadClientApi(client)
}

const MAIN_REF = 'f90aaa7440865c415faee7ad02b4520b2cc620c0'

export async function loadMainApi () {
  const { execFileSync } = await import('node:child_process')
  const { readFile } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  const root = fileURLToPath(new URL('..', import.meta.url))
  try {
    const main = execFileSync('git', ['show', `${MAIN_REF}:client.js`], {
      cwd: root,
      encoding: 'utf8',
    })
    return loadClientApi(main)
  } catch {
    const fixture = fileURLToPath(new URL('./fixtures/client-main-f90aaa74.js', import.meta.url))
    const main = await readFile(fixture, 'utf8')
    return loadClientApi(main)
  }
}