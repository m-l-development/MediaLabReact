import { format, useLang, type Lang } from '../../shared/i18n/i18n'

/** Tekstene i filoversikten. Norsk er kilden; en tekst uten engelsk stopper bygget. */
const EN = {
  'Sorter etter': 'Sort by', 'Synkende': 'Descending', 'Stigende': 'Ascending', 'Visning': 'View', 'Rutenett': 'Grid', 'Liste': 'List',
  'Sist endret': 'Last changed', 'Navn': 'Name',
  '{n} valgt': '{n} selected', 'Velg alle': 'Select all', 'Flytt': 'Move', 'Dupliser': 'Duplicate', 'Last ned': 'Download', 'Slett': 'Delete', 'Avbryt': 'Cancel',
  'Alle mapper': 'All folders', 'Gi nytt navn': 'Rename', 'Nytt navn': 'New name', 'Gi mappen nytt navn': 'Rename the folder', 'Fjern mappen': 'Remove folder', 'Ny mappe': 'New folder',
  'Navn på mappen': 'Folder name', 'Mappen «{name}» finnes allerede.': 'The folder “{name}” already exists.',
  'Flytt til mappe': 'Move to folder', 'Utenfor mapper': 'Outside folders',
  '{n} treff': '{n} matches', 'Ingen treff.': 'No matches.', 'Laster …': 'Loading …',
  'Velg «{name}»': 'Select “{name}”', 'Åpne «{name}»': 'Open “{name}”', 'Handlinger for «{name}»': 'Actions for “{name}”', 'Handlinger': 'Actions',
  'Slipp prosjektfilen her': 'Drop the project file here', 'Arbeider …': 'Working …', 'Lagre': 'Save',
  'Åpne': 'Open', 'Kopier': 'Copy', 'Klipp ut': 'Cut', 'Lim inn': 'Paste', 'Last ned prosjektfil': 'Download project file',
  '{n} klippet ut. Åpne en mappe og lim inn med {k}.': '{n} cut. Open a folder and paste with {k}.', '{n} kopiert. Lim inn med {k}.': '{n} copied. Paste with {k}.',
  'Søk i prosjektene': 'Search the projects', 'Prosjekter': 'Projects', '{n} prosjekter': '{n} projects', 'Varighet': 'Duration',
  'Søk i malene': 'Search the templates', 'Alle maler': 'All templates', '{n} maler': '{n} templates', 'Flytt til kategori': 'Move to category', 'Uten kategori': 'No category',
  'Navnet er endret.': 'The name has been changed.', '{n} kopiert.': '{n} copied.', '{n} slettet.': '{n} deleted.', '{n} lastet ned som prosjektfil.': '{n} downloaded as a project file.',
  '{n} flyttet til «{name}».': '{n} moved to “{name}”.', '{n} flyttet ut av mappen.': '{n} moved out of the folder.', '{n} er uten kategori.': '{n} now without a category.',
  'Mappen har fått nytt navn.': 'The folder has been renamed.', 'Mappen er fjernet.': 'The folder has been removed.',
  'Fjerne mappen «{name}»? Prosjektene i den slettes ikke, men legges utenfor mappen.': 'Remove the folder “{name}”? The projects in it are not deleted, but are placed outside the folder.',
  'Slette {n} prosjekter? Dette kan ikke angres.': 'Delete {n} projects? This cannot be undone.', 'Slette «{name}»? Dette kan ikke angres.': 'Delete “{name}”? This cannot be undone.',
  'Slette {n} maler? Dette kan ikke angres.': 'Delete {n} templates? This cannot be undone.',
  'Ikke slettet: {names}. Endret i en annen fane. Se over og slett på nytt om du vil.': 'Not deleted: {names}. Changed in another tab. Review and delete again if you want.',
  'kopi': 'copy', 'Ikke lastet ned: {names}. Noen av filene er ikke tilgjengelige her.': 'Not downloaded: {names}. Some of the files are not available here.',
  'Ikke slettet: {names}.': 'Not deleted: {names}.', 'Ikke lastet ned: {names}.': 'Not downloaded: {names}.',
  'Ikke kopiert: {names}. Filene ligger bare i prosjektmappen på PC-en.': 'Not copied: {names}. The files are only in the project folder on the PC.',
  'Slette {n} prosjekter? Filene ligger fortsatt i Dine medier, der du kan slette dem.': 'Delete {n} projects? The files are still in Your media, where you can delete them.',
  '{n} har en prosjektmappe på PC-en. Filene der blir liggende, og prosjektet kan åpnes igjen med «Åpne prosjektmappe».': '{n} have a project folder on the PC. The files there are kept, and the project can be opened again with “Open project folder”.',
  'Ikke gjort for {names}: en kategori har plass til høyst {max} maler.': 'Not done for {names}: a category holds at most {max} templates.',
  'Ingen prosjekter her. Dra et prosjekt hit, eller trykk «Nytt prosjekt».': 'No projects here. Drag a project here, or press “New project”.',
  'Ikke endret: {names}.': 'Not changed: {names}.', 'Kunne ikke lagre. Prøv igjen.': 'Could not save. Please try again.',
} as const
export type Phrase = keyof typeof EN
type Vars = Record<string, string | number>
const tr = (lang: Lang, p: Phrase, v?: Vars) => format(lang === 'en' ? EN[p] : p, v)
export type Tx = (p: Phrase, v?: Vars) => string
export function useTx(): Tx {
  const lang = useLang()
  return (p, v) => tr(lang, p, v)
}
