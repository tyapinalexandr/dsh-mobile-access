// DoD §13 mutations against client.js in memory; run targeted plan assertions.
// node test/mutations.mjs

import { readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function extractAssertTail (output) {
  const at = output.indexOf('AssertionError')
  if (at < 0) return output.trim().split('\n').slice(-3).join(' ').trim()
  return output.slice(at, at + 280).replace(/\s+/g, ' ').trim()
}

function testLabelFromOutput (output, hint) {
  const hints = String(hint ?? '').split('|').map((h) => h.trim()).filter(Boolean)
  for (const h of hints) {
    const re = new RegExp(`test ${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n']*'`)
    const m = output.match(re)
    if (m) return m[0]
  }
  const m = output.match(/'test \d+[^']*'/)?.[0]
  return m ?? extractAssertTail(output)
}

function hintMatches (label, hint) {
  const hints = String(hint ?? '').split('|').map((h) => h.trim()).filter(Boolean)
  if (hints.length === 0) return true
  return hints.some((h) => {
    const escaped = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`test ${escaped}(?:[^0-9]|$)`).test(label)
  })
}

const clientPath = fileURLToPath(new URL('../client.js', import.meta.url))
const gesturesPath = fileURLToPath(new URL('./gestures.mjs', import.meta.url))
const original = await readFile(clientPath, 'utf8')

const mutations = [
  {
    id: 'K1',
    name: 'feedQuiet returns immediately',
    apply (src) {
      return src.replace(
        `const feedQuiet = (event) => {
\t\t\t\tif (wheelState?.quietUntil == null) return;
\t\t\t\tconst time = sampleTime(event);
\t\t\t\tif (time >= wheelState.quietUntil) return;
\t\t\t\tconst deltaX = Number(event.deltaX) || 0;
\t\t\t\twheelState = classifyWheel(wheelState, {
\t\t\t\t\tdeltaX,
\t\t\t\t\tdeltaY: Number(event.deltaY) || 0,
\t\t\t\t\tdeltaMode: event.deltaMode,
\t\t\t\t\tctrlKey: event.ctrlKey === true,
\t\t\t\t\ttime,
\t\t\t\t}).state;
\t\t\t};`,
        `const feedQuiet = (event) => {
\t\t\t\treturn; /* K1 */
\t\t\t};`,
      )
    },
    testHint: '5',
    scenarioOnly: '05',
  },
  {
    id: 'K3a',
    name: 'forward always false',
    apply (src) {
      return src.replace(
        ': (typeof arrived?.seq === "number" && arrived.seq > curSeq);',
        ': false; /* K3a */',
      )
    },
    testHint: '22',
    scenarioOnly: '22',
  },
  {
    id: 'K3b',
    name: 'forward uses histSeq not curSeq',
    apply (src) {
      return src.replace('arrived.seq > curSeq', 'arrived.seq > histSeq /* K3b */')
    },
    testHint: '22',
    scenarioOnly: '22',
  },
  {
    id: 'K3c',
    name: 'overlay forward branch skips history.back',
    apply (src) {
      return src.replace(
        `if (arrived?.ma === "overlay" && forward) {
\t\t\t\t\tbumpSwallow(1);
\t\t\t\t\ttry {
\t\t\t\t\t\thistory?.back?.();
\t\t\t\t\t} catch {
\t\t\t\t\t\t// ignore
\t\t\t\t\t}
\t\t\t\t\treturn true;
\t\t\t\t}`,
        `if (arrived?.ma === "overlay" && forward) {
\t\t\t\t\tbumpSwallow(1);
\t\t\t\t\treturn true;
\t\t\t\t}`,
      )
    },
    testHint: '22',
    scenarioOnly: '22',
  },
  {
    id: 'K4',
    name: 'late sidebar skips replaceState sync',
    apply (src) {
      return src.replace(
        'const next = readNavigationPlace(ctx, view);\n\t\t\t\tremember(next, "replaceState", "nav", { preserveSeq: true });',
        'const next = readNavigationPlace(ctx, view);\n\t\t\t\t/* K4 */',
      )
    },
    testHint: '26',
    scenarioOnly: '26',
  },
  {
    id: 'K7',
    name: 'gesture veto disabled',
    apply (src) {
      return src.replace(
        'function isGestureVetoTarget(node, doc) {',
        'function isGestureVetoTarget(node, doc) {\n\t\t\treturn false; /* K7 */',
      )
    },
    testHint: '7',
    scenarioOnly: '07',
  },
  {
    id: 'K8a',
    name: 'swallowKeys is a no-op',
    apply (src) {
      return src.replace(
        'const swallowKeys = (event) => {\n\t\t\t\tif (!isSwallowing()) return;',
        'const swallowKeys = (event) => {\n\t\t\t\treturn; /* K8a */',
      )
    },
    testHint: '25',
    scenarioOnly: '25',
  },
  {
    id: 'K8c',
    name: 'swallowKeys blocks printable keys',
    apply (src) {
      return src.replace(
        `const key = event?.key;
\t\t\t\t// Browser shortcuts (Ctrl/Meta) must stay swallowed so Back does not
\t\t\t\t// reach the page while history and overlay state are inconsistent.
\t\t\t\tif (key != null && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;`,
        `const key = event?.key;
\t\t\t\t/* K8c printable guard */`,
      )
    },
    testHint: '25',
    scenarioOnly: '25',
  },
  {
    id: 'K8b',
    name: 'swallow not decremented on consumed pop',
    apply (src) {
      return src.replace(
        `if (swallow > 0) {
\t\t\t\t\tif (arrived?.place != null) {
\t\t\t\t\t\thooks.setPlace?.(arrived.place);
\t\t\t\t\t\thooks.placeRef.current = arrived.place;
\t\t\t\t\t}
\t\t\t\t\tswallow = Math.max(0, swallow - 1);`,
        `if (swallow > 0) {
\t\t\t\t\tif (arrived?.place != null) {
\t\t\t\t\t\thooks.setPlace?.(arrived.place);
\t\t\t\t\t\thooks.placeRef.current = arrived.place;
\t\t\t\t\t}
\t\t\t\t\t/* K8b */`,
      )
    },
    testHint: '19',
    scenarioOnly: '19',
  },
  {
    id: 'K9',
    name: 'overlay records without activation window',
    apply (src) {
      return src.replace(
        'const mayRecordOverlay = (seenAt) => {',
        'const mayRecordOverlay = (seenAt) => { return true; /* K9 */',
      )
    },
    testHint: '18',
    scenarioOnly: '18',
  },
  {
    id: 'N1late',
    name: 'late pop seq swallow refill (removed in r2)',
    apply (src) {
      let out = src.replace(
        '\t\t\tconst tryConsumePop = (arrived, meta) => {',
        '\t\t\tlet latePopTimer = null;\n\t\t\tconst tryConsumePop = (arrived, meta) => {',
      )
      out = out.replace(
        `\t\t\t\t\ttry {
\t\t\t\t\t\thistory?.forward?.();
\t\t\t\t\t} catch {
\t\t\t\t\t\t// ignore
\t\t\t\t\t}
\t\t\t\t\treturn true;
\t\t\t\t}
\t\t\t\treturn false;
\t\t\t};`,
        `\t\t\t\t\ttry {
\t\t\t\t\t\thistory?.forward?.();
\t\t\t\t\t} catch {
\t\t\t\t\t\t// ignore
\t\t\t\t\t}
\t\t\t\t\treturn true;
\t\t\t\t}
\t\t\t\tif (arrived?.ma === "nav" && typeof arrived.seq === "number" && arrived.seq !== expectSeq) {
\t\t\t\t\tif (latePopTimer != null) clearTimeout(latePopTimer);
\t\t\t\t\tconst expectAtPop = expectSeq;
\t\t\t\t\tlatePopTimer = setTimeout(() => {
\t\t\t\t\t\tif (Number(history?.state?.seq ?? 0) !== expectAtPop) bumpSwallow(1);
\t\t\t\t\t\tlatePopTimer = null;
\t\t\t\t\t}, 1000);
\t\t\t\t}
\t\t\t\treturn false;
\t\t\t};`,
      )
      out = out.replace(
        `stop: () => {
\t\t\t\t\tobserver.disconnect();
\t\t\t\t\tstopKeys();
\t\t\t\t\tclearSwallowTimer();
\t\t\t\t\toverlayMarks = 0;`,
        `stop: () => {
\t\t\t\t\tobserver.disconnect();
\t\t\t\t\tstopKeys();
\t\t\t\t\tclearSwallowTimer();
\t\t\t\t\tif (latePopTimer != null) clearTimeout(latePopTimer);
\t\t\t\t\toverlayMarks = 0;`,
      )
      return out
    },
    testHint: '27',
    scenarioOnly: '27',
  },
  {
    id: 'N2anywhere',
    name: 'anywhere right strip opens R on swipe right',
    apply (src) {
      return src.replace(
        `if (direction === "right" && fromRightEdge && leaveToSystemForward(facts, startX, width)) return null;
\t\t\treturn action;
\t\t}`,
        `if (direction === "right" && fromRightEdge && leaveToSystemForward(facts, startX, width)) return null;
\t\t\tlet next = action;
\t\t\tconst { session, R } = state;
\t\t\tif (next == null && session && (R === "shut" || R === "none") && direction === "right" && fromRightEdge
\t\t\t\t&& !leaveToSystemForward(facts, startX, width)) {
\t\t\t\tnext = "openR";
\t\t\t}
\t\t\treturn next;
\t\t}`,
      )
    },
    testHint: '27',
    scenarioOnly: '27',
  },
  {
    id: 'O28menu',
    name: 'command data-trigger-menu not recognized as overlay',
    apply (src) {
      return src.replace(
        ', [data-trigger-menu]',
        '',
      ).replace(
        `if (typeof node.getAttribute === "function" && node.getAttribute("data-trigger-menu") != null) {
				// DSH ui-input-trigger MenuView (combobox popup over the composer).
				return true;
			}
			`,
        '',
      )
    },
    testHint: '28',
    scenarioOnly: '28',
  },
  {
    id: 'K12',
    name: 'sidebar poll interval not cleared on stop',
    apply (src) {
      return src.replaceAll(
        'if (sidebarPollTimer != null) clearInterval(sidebarPollTimer);',
        '/* K12 */',
      )
    },
    testHint: '26',
    scenarioOnly: '26',
  },
  {
    id: 'NM',
    name: 'non-modal dialog with listbox not overlay',
    apply (src) {
      return src.replace(
        `if (role === "dialog" && modal !== "true") {
				// ClockPicker listboxes and the DatePicker grid sit in one non-modal dialog.
				// A dialog with neither (ContextMeter, StatsPills) is not an overlay.
				if (typeof node.querySelector === "function") {
					if (node.querySelector('[role="listbox"]') != null) return true;
					if (node.querySelector('[role="grid"]') != null) return true;
				}
			}
			`,
        '',
      )
    },
    testHint: '29',
    scenarioOnly: '29',
  },
  {
    id: 'R6',
    name: 'any non-modal dialog is an overlay',
    apply (src) {
      return src.replace(
        `if (typeof node.querySelector === "function") {
					if (node.querySelector('[role="listbox"]') != null) return true;
					if (node.querySelector('[role="grid"]') != null) return true;
				}`,
        'return true; /* R6 */',
      )
    },
    testHint: '29',
    scenarioOnly: '29',
  },
  {
    id: 'K3d',
    name: 'replaceState stamps a fresh seq',
    apply (src) {
      return src.replace(
        'const keepExisting = method === "replaceState" && Number.isFinite(existingSeq);',
        'const keepExisting = false; /* K3d */',
      )
    },
    testHint: '30',
    scenarioOnly: '30',
  },
  {
    id: 'DSEL',
    name: 'overlay selector modal dialog only',
    apply (src) {
      return src.replace(
        "const OVERLAY_SELECTOR = '[role=\"dialog\"], [data-menu-popup]",
        "const OVERLAY_SELECTOR = '[role=\"dialog\"][aria-modal=\"true\"], [data-menu-popup]",
      )
    },
    testHint: '29',
    scenarioOnly: '29',
  },
  {
    id: 'TMsel',
    name: 'data-trigger-menu dropped from overlay selector',
    apply (src) {
      return src.replace(
        ', [data-trigger-menu]',
        '',
      )
    },
    testHint: '28',
    scenarioOnly: '28',
  },
  {
    id: 'TMattr',
    name: 'data-trigger-menu dropped from overlay observer',
    apply (src) {
      return src.replace(
        '"data-trigger-menu", ',
        '',
      )
    },
    testHint: '28',
    scenarioOnly: '28',
  },
  {
    id: 'OT',
    name: 'openTab called for non-guide tab id',
    apply (src) {
      return src.replace(
        `if (typeof service.openTab === "function" && tab.kind === "guide") {
\t\t\t\t\t\tservice.openTab("guide");
\t\t\t\t\t}`,
        `if (typeof service.openTab === "function" && tab.kind === "guide") {
\t\t\t\t\t\tservice.openTab("guide");
\t\t\t\t\t} else if (typeof service.openTab === "function" && tab.id != null) {
\t\t\t\t\t\tservice.openTab(tab.id); /* OT */
\t\t\t\t\t}`,
      )
    },
    testHint: '13',
    scenarioOnly: '13',
  },
  {
    id: 'OF',
    name: 'stubborn docked peel replaced with forward bounce',
    apply (src) {
      return src.replace(
        `if (dockedShellNavPeel) {
							dockedShellNavPeel = false;
							return false;
						}`,
        `if (dockedShellNavPeel) {
							dockedShellNavPeel = false;
							/* OF */
							bumpSwallow(1);
							try {
								history?.forward?.();
							} catch {
								// ignore
							}
							return true;
						}`,
      )
    },
    testHint: '29',
    scenarioOnly: '29',
  },
  {
    id: 'PA',
    name: 'docked overlay Back peels nav without microtask wait',
    apply (src) {
      return src.replace(
        `const peelArm = ++dockedPeelArm;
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
						return true;`,
        `/* PA */ if (domCount() > 0) return false;
						return true;`,
      )
    },
    testHint: '29 PA Back over picker keeps screen B',
    scenarioOnly: '29',
  },
  {
    id: 'D7',
    name: 'dockedShellNavPeel never reset when overlays gone',
    apply (src) {
      return src.replace(
        `if (count === 0) {
					dockedShellNavPeel = false;
					dockedPeelArm += 1;
				}`,
        `/* D7 */`,
      )
    },
    testHint: '29 stale peel flag cleared',
    scenarioOnly: '29',
  },
  {
    id: 'PRE',
    name: 'pre-existing docked shells ignore first Back',
    apply (src) {
      return src.replace(
        `const peelArm = ++dockedPeelArm;`,
        `if (remain.every((node) => preExistingOverlays.has(node))) return false;
						const peelArm = ++dockedPeelArm;`,
      )
    },
    testHint: '29 pre-install docked picker: Back keeps screen on B',
    scenarioOnly: '29',
  },
  {
    id: 'K13',
    name: 'overlay observer not disconnected on stop',
    apply (src) {
      return src.replace('stop: () => {\n\t\t\t\t\tobserver.disconnect();', 'stop: () => { /* K13 */')
    },
    testHint: '25',
    scenarioOnly: '25',
  },
  {
    id: 'K16a',
    name: 'right strip without iOS inset',
    apply (src) {
      return src.replace(
        'return x >= w - inset - RIGHT_PANEL_EDGE_PX && x < w - inset;',
        'return x >= w - RIGHT_PANEL_EDGE_PX; /* K16a */',
      )
    },
    testHint: '1',
    scenarioOnly: '01',
  },
  {
    id: 'K16b',
    name: 'right strip upper bound removed (into system Forward)',
    apply (src) {
      return src.replace(
        `function fromAppRightPanelEdge(facts, startX, width) {
			const w = Number(width);
			const x = Number(startX);
			if (!(w > 0)) return false;
			if (leaveToSystemForward(facts, startX, width)) return false;
			if (isIosSafariTab(facts)) {
				const inset = IOS_SYSTEM_EDGE_PX;
				return x >= w - inset - RIGHT_PANEL_EDGE_PX && x < w - inset;
			}
			return x >= w - RIGHT_PANEL_EDGE_PX;
		}`,
        `function fromAppRightPanelEdge(facts, startX, width) {
			const w = Number(width);
			const x = Number(startX);
			if (!(w > 0)) return false;
			if (isIosSafariTab(facts)) {
				const inset = IOS_SYSTEM_EDGE_PX;
				return x >= w - inset - RIGHT_PANEL_EDGE_PX && x < w; /* K16b */
			}
			return x >= w - RIGHT_PANEL_EDGE_PX;
		}`,
      )
    },
    testHint: '1',
    scenarioOnly: '01',
  },
  {
    id: 'B1',
    name: 'popHandledOverlayClose skipped on orphan overlay Back',
    apply (src) {
      return src.replace(
        `					}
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
			};`,
        `					}
					/* B1 */
					bumpSwallow(1);
					try {
						history?.forward?.();
					} catch {
						// ignore
					}
					return true;
				}
				return false;
			};`,
      )
    },
    testHint: '19 P2',
    scenarioOnly: '19',
  },
  {
    id: 'B1o',
    name: 'popHandledOverlayClose skipped on overlay stub pop',
    apply (src) {
      return src.replace(
        `if (arrived?.ma === "overlay") {
\t\t\t\t\tif (overlayMarks > 0) overlayMarks -= 1;
\t\t\t\t\tpopHandledOverlayClose += 1;
\t\t\t\t\tcloseOverlayEscape();`,
        `if (arrived?.ma === "overlay") {
\t\t\t\t\tif (overlayMarks > 0) overlayMarks -= 1;
\t\t\t\t\t/* B1o */
\t\t\t\t\tcloseOverlayEscape();`,
      )
    },
    testHint: '20',
    scenarioOnly: '20',
  },
  {
    id: 'V1bump2',
    name: 'orphan overlay bumpSwallow(2)',
    apply (src) {
      return src.replace(
        `					}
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
			};`,
        `					}
					popHandledOverlayClose += 1;
					bumpSwallow(2); /* V1bump2 */
					try {
						history?.forward?.();
					} catch {
						// ignore
					}
					return true;
				}
				return false;
			};`,
      )
    },
    testHint: '19 P2b',
    scenarioOnly: '19',
  },
  {
    id: 'V1goK',
    name: 'bumpSwallow(k) when k overlays close',
    apply (src) {
      return src.replace(
        `bumpSwallow(1);
\t\t\t\t\tif (typeof history?.go === "function") {
\t\t\t\t\t\ttry {
\t\t\t\t\t\t\thistory.go(-k);`,
        `bumpSwallow(k); /* V1goK */
\t\t\t\t\tif (typeof history?.go === "function") {
\t\t\t\t\t\ttry {
\t\t\t\t\t\t\thistory.go(-k);`,
      )
    },
    testHint: '19',
    scenarioOnly: '19',
  },
  {
    id: 'V3retry',
    name: 'rightbar mount retries removed',
    apply (src) {
      return src.replace(
        `let rightRetry = 0;
\t\t\t\tconst retryRight = () => {
\t\t\t\t\tif (rightRetry >= 4) return;
\t\t\t\t\trightRetry += 1;
\t\t\t\t\tif (sidebarRightOf(ctx) == null) {
\t\t\t\t\t\tsetTimeout(retryRight, 250);
\t\t\t\t\t\treturn;
\t\t\t\t\t}
\t\t\t\t\tconst screenNow = readNavigationPlace(ctx, view);
\t\t\t\t\tif (screenNow.rightbar === target.rightbar && sameRightbarTab(screenNow.rightbarTab, target.rightbarTab)) return;
\t\t\t\t\tapplyRightbarPlace(ctx, target);
\t\t\t\t};
\t\t\t\tif (missingRight && target.rightbar != null && target.rightbar !== "none") {
\t\t\t\t\tsetTimeout(retryRight, 250);
\t\t\t\t}`,
        '/* V3retry */',
      )
    },
    testHint: '26',
    scenarioOnly: '26',
  },
  {
    id: 'V3restore',
    name: 'onRestoreEnd cleared restoring handshake',
    apply (src) {
      return src.replace(
        `\t\t\t\t\t\tonRestoreEnd: () => {\n\t\t\t\t\t\t\trestoring = false;\n\t\t\t\t\t\t},`,
        '\t\t\t\t\t\tonRestoreEnd: () => { /* V3restore */ },',
      )
    },
    testHint: '14',
    scenarioOnly: '14',
  },
  {
    id: 'V3sync',
    name: 'restore mount seen guard removed',
    apply (src) {
      return src.replace(
        'if (seen) unsubscribe();\n\t\t\t\t\telse if (onMountedWait != null) onMountedWait(unsubscribe);',
        'if (onMountedWait != null) onMountedWait(unsubscribe); /* V3sync */',
      )
    },
    testHint: '14',
    scenarioOnly: '14',
  },
  {
    id: 'V1ctrl',
    name: 'Ctrl/Meta not swallowed during overlay swallow',
    apply (src) {
      return src.replace(
        'const swallowKeys = (event) => {\n\t\t\t\tif (!isSwallowing()) return;',
        'const swallowKeys = (event) => {\n\t\t\t\tif (!isSwallowing()) return;\n\t\t\t\tif (event.ctrlKey === true || event.metaKey === true) return; /* V1ctrl */',
      )
    },
    testHint: '25',
    scenarioOnly: '25',
  },
  {
    id: 'M23',
    name: 'legacy trap history entry not relabeled to nav',
    apply (src) {
      return src.replace(
        'if (!(stored?.ma === "nav" && sameNavigationPlace(stored.place, place))) remember(place, "replaceState");',
        'if (stored?.ma === "nav" && !sameNavigationPlace(stored.place, place)) remember(place, "replaceState"); /* M23 */',
      )
    },
    testHint: '23',
    scenarioOnly: '23',
  },
  {
    id: 'V4',
    name: 'guide restore uses tab id not kind',
    apply (src) {
      return src.replace(
        `if (typeof service.openTab === "function" && tab.kind === "guide") {
\t\t\t\t\t\tservice.openTab("guide");
\t\t\t\t\t}`,
        `if (typeof service.openTab === "function" && tab.kind === "guide") {
\t\t\t\t\t\tservice.openTab(tab.id); /* V4 */
\t\t\t\t\t}`,
      )
    },
    testHint: '13',
    scenarioOnly: '13',
  },
  {
    id: 'M5a',
    name: 'scroller branch clears wheelState instead of feedQuiet',
    apply (src) {
      const start = src.indexOf('function installMenuWheel')
      const end = src.indexOf('function installSettingsGestures', start)
      if (start < 0 || end < 0) return src
      const chunk = src.slice(start, end).replace(
        `if (hint !== undefined && scrollableAncestor(target, hint) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t\treturn;
\t\t\t\t}`,
        `if (hint !== undefined && scrollableAncestor(target, hint) != null) {
\t\t\t\t\twheelState = null;
\t\t\t\t}`,
      ).replace(
        `if (scrollableAncestor(target, undefined) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t\treturn;
\t\t\t\t}`,
        `if (scrollableAncestor(target, undefined) != null) {
\t\t\t\t\twheelState = null;
\t\t\t\t}`,
      )
      return src.slice(0, start) + chunk + src.slice(end)
    },
    testHint: '5',
    scenarioOnly: '05',
  },
  {
    id: 'M11',
    name: 'sameNavigationPlace without rightbar',
    apply (src) {
      return src.replace(
        '&& left.rightbar === right.rightbar\n\t\t\t\t&& sameRightbarTab(left.rightbarTab, right.rightbarTab)',
        '/* M11 */',
      )
    },
    testHint: '11',
  },
  {
    id: 'M12',
    name: 'onTabChip bubble instead of capture',
    apply (src) {
      return src.replace(
        'listen(win, "click", onTabChip, capture),',
        'listen(win, "click", onTabChip, { capture: false, passive: true }),',
      )
    },
    testHint: '12',
  },
  {
    id: 'M14sync',
    name: 'mounted subscribe seen guard removed',
    apply (src) {
      return src.replace(
        'if (seen) unsubscribe();\n\t\t\t\t\telse if (onMountedWait != null) onMountedWait(unsubscribe);',
        'if (onMountedWait != null) onMountedWait(unsubscribe);',
      )
    },
    testHint: '14',
    scenarioOnly: '14',
  },
  {
    id: 'M25',
    name: 'overlay stub pushed while swallowing',
    apply (src) {
      let out = src.replace(
        'if (isSwallowing() || hooks.restoring?.() === true) {\n\t\t\t\t\tpendingOverlays.push({ seenAt, node });\n\t\t\t\t\treturn;\n\t\t\t\t}',
        'if (isSwallowing() || hooks.restoring?.() === true) {\n\t\t\t\t\tpushStub(seenAt, overlayMarks + 1, node);\n\t\t\t\t\treturn;\n\t\t\t\t}',
      )
      out = out.replace(
        'for (const node of newcomers) pendingOverlays.push({ seenAt, node });',
        'for (const node of newcomers) pushStub(seenAt, overlayMarks + 1, node); /* M25 */',
      )
      return out
    },
    testHint: '25',
    scenarioOnly: '25',
  },
]

function runGestures (scenarioOnly) {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  if (scenarioOnly) env.GESTURES_SCENARIO = scenarioOnly
  return spawnSync(process.execPath, [gesturesPath], {
    env,
    encoding: 'utf8',
    timeout: 120000,
  })
}

const baselineScenarios = [...new Set(mutations.map((mut) => mut.scenarioOnly).filter(Boolean))]
for (const scenario of baselineScenarios) {
  const result = runGestures(scenario)
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    console.error(`baseline scenario ${scenario} failed on the original client.js`)
    console.error(output.slice(-2000))
    process.exit(1)
  }
}

const rows = []
try {
  for (const mut of mutations) {
    const mutated = mut.apply(original)
    if (mutated === original) {
      rows.push({ mutation: mut.id, failed: false, hint: mut.testHint, output: 'mutation pattern not applied' })
      continue
    }
    await writeFile(clientPath, mutated, 'utf8')
    const result = runGestures(mut.scenarioOnly)
    const failed = result.status !== 0
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    const label = failed ? testLabelFromOutput(output, mut.testHint) : 'ok'
    let killed = failed
    if (killed && mut.testHint && !hintMatches(label, mut.testHint)) {
      killed = false
      rows.push({
        mutation: mut.id,
        failed: false,
        hint: mut.testHint,
        output: `hint mismatch (expected ${mut.testHint}): ${label}`,
      })
      continue
    }
    rows.push({ mutation: mut.id, failed: killed, hint: mut.testHint, output: killed ? label : 'pass (unexpected)' })
  }
} finally {
  await writeFile(clientPath, original, 'utf8')
}

console.log('mutation | fails | failed assert')
let bad = 0
for (const row of rows) {
  if (!row.failed) bad += 1
  console.log(`${row.mutation}: ${row.failed ? `FAIL — ${row.output}` : `${row.output}`}`)
}

if (bad > 0) process.exit(1)
console.log('mutations: OK')