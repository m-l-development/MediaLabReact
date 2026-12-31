/**
 * Hurtigtastene i hver app, slik de faktisk er bundet i koden (PhotoDesign.tsx, ThumbnailStudio.tsx, motion-design/
 * controller.onKey, loop-studio/controller.onKey, Mockups.tsx, shared/mask/MaskEditor, shared/lib/useStageNav).
 * Vises i snarveipanelet (ShortcutsPanel: «?» eller Ctrl/⌘+Shift+?, som i Figma). «Mod» = Ctrl på Windows, ⌘ på macOS.
 * Hold listen i takt med tastene når de endres; e2e/shortcuts-panel.spec.ts kontrollerer et utvalg mot appene.
 */
import type { Lang } from '../i18n/i18n'

export interface Shortcut {
  keys: string
  label: readonly [no: string, en: string]
}
export interface ShortcutGroup {
  title: readonly [no: string, en: string]
  items: readonly Shortcut[]
}

const s = (keys: string, no: string, en: string): Shortcut => ({ keys, label: [no, en] })
const g = (no: string, en: string, items: Shortcut[]): ShortcutGroup => ({ title: [no, en], items })

/** Arbeidsflaten (lerret): samme i Photo Design, Thumbnail Studio og maskeredigeringen. */
const canvas = g('Arbeidsflaten', 'Canvas', [
  s('Shift + hjul', 'Zoom rundt pekeren', 'Zoom at the pointer'),
  s('Knip / to fingre (berøring)', 'Jevn zoom', 'Smooth zoom'),
  s('Hjul / to fingre', 'Rull', 'Scroll'),
  s('Mellomrom + dra', 'Panorer (midlertidig hånd)', 'Pan (temporary hand)'),
  s('Midtknapp + dra', 'Panorer', 'Pan'),
  s('+ / −', 'Zoom inn / ut', 'Zoom in / out'),
  s('0 / Shift+1', 'Tilpass til vinduet', 'Fit to window'),
  s('Shift+0', '100 %', '100%'),
  s('Shift+2', 'Zoom til markering', 'Zoom to selection'),
  s('Alt+0', 'Forrige visning', 'Previous view'),
  s('Høyreklikk / Shift+F10', 'Meny for det som er under pekeren / valgt', 'Menu for what is under the pointer / selected'),
])

/** Mus og peker i Photo Design og Thumbnail Studio (sto før som hjelpetekst under lerretet). */
const pointer = g('Med musen', 'With the mouse', [
  s('Klikk', 'Velg et lag', 'Select a layer'),
  s('Dobbeltklikk på et bilde', 'Beskjær', 'Crop'),
  s('Shift + klikk', 'Velg flere lag og flytt eller skaler dem sammen', 'Select several layers and move or scale them together'),
  s('Dra', 'Flytt', 'Move'),
  s('Alt + dra', 'Lag en kopi', 'Make a copy'),
  s('Hjørner (hold Shift)', 'Endre størrelse (fritt forhold)', 'Resize (free ratio)'),
  s('Dra inn et bilde', 'Legg bildet til', 'Add the image'),
])

const editing = g('Redigering', 'Editing', [
  s('Mod+Z', 'Angre', 'Undo'),
  s('Mod+Shift+Z / Mod+Y', 'Gjør om', 'Redo'),
  s('Mod+C / Mod+X / Mod+V', 'Kopier / klipp ut / lim inn lag', 'Copy / cut / paste layers'),
  s('Mod+D', 'Dupliser', 'Duplicate'),
  s('Delete / Backspace', 'Slett valgte', 'Delete selection'),
  s('Piltaster (Shift: ×10)', 'Flytt valgte', 'Nudge selection'),
  s('Escape', 'Avbryt draing / fjern markering', 'Cancel drag / deselect'),
])

const values = g('Tallverdier', 'Values', [
  s('Klikk / Enter / F2', 'Skriv inn verdien', 'Type the value'),
  s('Pil opp / ned (Shift: ×10)', 'Endre med ett steg', 'Change by one step'),
  s('Enter / Escape', 'Godta / forkast', 'Accept / discard'),
])

const help = g('Hjelp', 'Help', [s('? / Mod+Shift+?', 'Vis hurtigtastene', 'Show shortcuts')])

export const SHORTCUTS: Record<string, readonly ShortcutGroup[]> = {
  'photo-design': [
    pointer,
    canvas,
    editing,
    g('Lag og verktøy', 'Layers and tools', [
      s('Mod+A', 'Velg alle lag', 'Select all layers'),
      s('Mod+G / Mod+Shift+G', 'Grupper / del opp', 'Group / ungroup'),
      s('Alt + dra', 'Lag en kopi av laget', 'Make a copy of the layer'),
      s('V', 'Flytt', 'Move'),
      s('C', 'Beskjær (bildelag)', 'Crop (image layer)'),
      s('B', 'Pensel for utklipp (bildelag)', 'Cut-out brush (image layer)'),
      s('Mod+S', 'Lagre', 'Save'),
      s('← / → (bildeserie)', 'Forrige / neste bilde', 'Previous / next image'),
    ]),
    values,
    help,
  ],
  'thumbnail-studio': [
    pointer,
    canvas,
    editing,
    g('Lag', 'Layers', [
      s('Mod+A', 'Velg alle lag', 'Select all layers'),
      s('Mod+G / Mod+Shift+G', 'Grupper / del opp', 'Group / ungroup'),
      s('Alt + dra', 'Lag en kopi av laget', 'Make a copy of the layer'),
      s('Mod+S', 'Lagre', 'Save'),
      s('Shift+H / Shift+V', 'Speilvend vannrett / loddrett', 'Flip horizontal / vertical'),
      s('Enter / Escape (beskjæring)', 'Bruk / avbryt beskjæring', 'Apply / cancel crop'),
    ]),
    values,
    help,
  ],
  'motion-design': [
    g('Tidslinjen', 'Timeline', [
      s('Hjul / to fingre opp–ned', 'Rull mellom spor', 'Scroll between tracks'),
      s('To fingre sidelengs', 'Rull i tid', 'Scroll in time'),
      s('Shift + hjul / Mod + hjul / Alt + hjul / knip', 'Zoom i tid rundt pekeren', 'Zoom in time at the pointer'),
      s('+ / − (Avansert)', 'Zoom i tid rundt spillehodet', 'Zoom in time around the playhead'),
      s('Shift+Z (Avansert)', 'Tilpass hele tidslinjen', 'Fit the whole timeline'),
      s('Mellomrom', 'Spill av / pause', 'Play / pause'),
      s('← / → (Shift: 1 s)', 'Ett bilde / ett sekund', 'One frame / one second'),
      s('Home / End', 'Til start / slutt', 'To start / end'),
      s('F', 'Fullskjerm for forhåndsvisningen (Escape avslutter)', 'Full screen preview (Escape exits)'),
    ]),
    g('Klipp', 'Clips', [
      s('Mod+A', 'Velg alt på tidslinjen', 'Select everything on the timeline'),
      s('S', 'Del ved spillehodet', 'Split at the playhead'),
      s('Q / W (Avansert)', 'Trim start / slutt til spillehodet', 'Trim start / end to the playhead'),
      s('Alt + ← / → (Avansert)', 'Flytt klippet', 'Move the clip'),
      s('Alt + ↑ / ↓ (Avansert)', 'Flytt til spor over / under', 'Move to track above / below'),
      s('M', 'Sett / fjern markør', 'Add / remove marker'),
      s('Mod+L / Mod+Shift+L', 'Koble / løs opp bilde og lyd', 'Link / unlink video and audio'),
      s('Mod+Alt+C / Mod+Alt+V', 'Kopier / lim inn farge og lyd', 'Copy / paste colour and audio'),
      s('Høyreklikk / Shift+F10 i tidslinjen', 'Meny for klipp, spor, tid og markør', 'Clip, track, time and marker menu'),
      s('Høyreklikk / Shift+F10 i forhåndsvisningen', 'Meny for objektet under pekeren', 'Menu for the object under the pointer'),
      s('Høyreklikk i mediebiblioteket', 'Legg filen på et spor / bytt media', 'Add the file to a track / replace media'),
    ]),
    editing,
    values,
    help,
  ],
  'campaign-studio': [
    g('Sidene i kampanjen', 'Campaign pages', [
      s('Mod+C / Mod+X / Mod+V', 'Kopier / klipp ut / lim inn sider (også i en annen kampanje)', 'Copy / cut / paste pages (also into another campaign)'),
      s('Mod+D', 'Dupliser', 'Duplicate'),
      s('Mod+A', 'Velg alle sidene', 'Select all pages'),
      s('Mod + klikk / Shift + klikk', 'Velg flere sider', 'Select several pages'),
      s('Delete / Backspace', 'Slett valgte', 'Delete selection'),
      s('Escape', 'Fjern markeringen', 'Clear the selection'),
      s('Mod+Z / Mod+Shift+Z / Mod+Y', 'Angre / gjør om', 'Undo / redo'),
      s('Høyreklikk / Shift+F10', 'Meny for siden', 'Page menu'),
    ]),
    canvas,
    editing,
    help,
  ],
  'loop-studio': [
    g('Loop', 'Loop', [
      s('Mellomrom', 'Spill av / pause', 'Play / pause'),
      s('Mod+Z / Mod+Shift+Z', 'Angre / gjør om', 'Undo / redo'),
      s('Alt + ← / → / Home / End', 'Flytt valgt slide', 'Move the selected slide'),
      s('Shift + hjul / knip med to fingre over forhåndsvisningen', 'Zoom rundt pekeren', 'Zoom at the pointer'),
      s('Mod+C / Mod+X / Mod+V', 'Kopier / klipp ut / lim inn valgt slide eller element', 'Copy / cut / paste the selected slide or element'),
      s('Mod+D', 'Dupliser', 'Duplicate'),
      s('Delete / Backspace', 'Slett valgt element, eller sliden når kortet har fokus', 'Delete the selected element, or the slide when its card has focus'),
      s('Mod+S', 'Lagre', 'Save'),
      s('Høyreklikk / Shift+F10 på en slide', 'Kopier, dupliser, skjul, flytt, fjern', 'Copy, duplicate, hide, move, remove'),
    ]),
    values,
    help,
  ],
  mockups: [
    g('Mockups', 'Mockups', [
      s('Mod+Z / Mod+Shift+Z / Mod+Y', 'Angre / gjør om', 'Undo / redo'),
      s('Delete / Backspace', 'Fjern designet', 'Remove the design'),
      s('← / →', 'Forrige / neste mockup', 'Previous / next mockup'),
      s('Escape', 'Avslutt plassering / lukk', 'Finish placing / close'),
      s('Høyreklikk / Shift+F10', 'Meny for designet', 'Design menu'),
      s('Shift + hjul / knip', 'Zoom rundt pekeren', 'Zoom at the pointer'),
      s('Mellomrom + dra / midtknapp', 'Panorer', 'Pan'),
      s('+ / − / 0', 'Zoom inn / ut / tilpass', 'Zoom in / out / fit'),
      s('Alt+0', 'Forrige visning', 'Previous view'),
    ]),
    values,
    help,
  ],
  'isolate-subject': [
    g('Maskeredigering («Finjuster masken»)', 'Mask editing («Refine the mask»)', [
      s('B / R / E / L / V', 'Pensel / rektangel / ellipse / lasso / velg objekt', 'Brush / rectangle / ellipse / lasso / select object'),
      s('X', 'Bytt mellom Behold og Fjern', 'Switch Keep and Remove'),
      s('[ / ]', 'Mindre / større pensel', 'Smaller / larger brush'),
      s('Alt + hjul', 'Penselstørrelse', 'Brush size'),
      s('Mod+Z / Mod+Shift+Z', 'Angre / gjør om', 'Undo / redo'),
      s('Escape (under strøk)', 'Avbryt strøket', 'Cancel the stroke'),
    ]),
    canvas,
    values,
    help,
  ],
}

export const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/** «Mod+Shift+Z» → «Ctrl+Shift+Z» (Windows) / «⌘⇧Z» (macOS). */
export function formatKeys(keys: string, mac = isMac()): string {
  if (!mac) return keys.replace(/\bMod\b/g, 'Ctrl')
  return keys.replace(/\bMod\+/g, '⌘').replace(/\bShift\+/g, '⇧').replace(/\bAlt\+/g, '⌥').replace(/\bMod\b/g, '⌘').replace(/\bAlt\b/g, '⌥')
}

/** Tastene i en ferdig tekst for maskinen brukeren har: «⌘D» på Mac, «Ctrl+D» ellers (og «Ctrl+Z» → «⌘Z» på Mac). */
export function osKeys(text: string, mac = isMac()): string {
  if (mac) return text.replace(/\bCtrl\+Shift\+/g, '⇧⌘').replace(/\bCtrl\+/g, '⌘')
  return text.replace(/⇧⌘/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+')
}

export const pick = (p: readonly [string, string], lang: Lang): string => (lang === 'en' ? p[1] : p[0])
