/**
 * Designforslag (L8): regelbasert motor uten UI. Photo Design bruker den i features/photo-design/SuggestPanel.tsx
 * (SuggestPanel/SuggestDialog, mode 'new' gir et ferdig PdDoc i onUse – kan også brukes fra Campaign Studio).
 */
export { churchYear, defaultSeason, easter, firstAdvent, allSaints, SEASONS, type ChurchYear, type Season, type Upcoming } from './church-year'
export { deriveTags, loadPhotoCatalog, catalogColors, toneOf, KINDS, KIND_CAT, OCCASIONS, STYLES, HOLIDAYS, RELATED, type CatalogEntry, type Kind, type Look, type Occasion, type Style, type TemplateTags, type Tone } from './tags'
export { suggest, score, POINTS, MIN_SUGGESTIONS, MAX_SUGGESTIONS, type Reason, type ReasonKey, type Scored, type SuggestInput } from './rank'
