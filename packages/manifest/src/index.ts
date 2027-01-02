export { withShortcut } from './adding.ts';
export { type Automation, framed, readAutomation } from './automation.ts';
export type { Field } from './copies.ts';
export {
  dataFrom,
  inShort,
  isPage,
  lettersIn,
  madeIn,
  nextIn,
  type Place,
  refusalIn,
  waysIn,
  whereIs,
  wordsInPiece,
} from './data.ts';
export { nameInPage, type Wanted, wantedOf } from './elements.ts';
export {
  groupsIn,
  isCss,
  isGroup,
  listsIn,
  type Path,
  type Picked,
  partsOf,
  pick,
  textOf,
  unescaped,
  whyMissing,
} from './fields.ts';
export {
  aboutForm,
  buttonOf,
  type FormButton,
  type FormField,
  filledForm,
  formWith,
  isAsSent,
  type PageForm,
} from './filling.ts';
export { type Once, type WayFound, type WaysFound, waysFrom } from './keeping.ts';
export {
  fits,
  type Hides,
  inWords,
  isItsOwn,
  isOn,
  lostIn,
  type Manifest,
  type Page,
  type Rule,
  type RuleOf,
  rulesAt,
} from './manifest.ts';
export { partsIn } from './parts.ts';
export { isLentThere, mayBeSent, readAsking, readManifest, siteCalled } from './read.ts';
export {
  type Along,
  type Asking,
  addressOf,
  along,
  type FormOf,
  groupFrom,
  groupOf,
  type Header,
  isLent,
  isNumber,
  isRest,
  type Leaf,
  type Lent,
  type Method,
  methods,
  numbersIn,
  pagesIn,
  pairsOf,
  plainOf,
  restOf,
  type Seen,
  type Sending,
  type Sent,
  type Spot,
  seenAt,
  sentFrom,
  textIn,
  textsAlong,
  withAlong,
  withFields,
  withForm,
  withLeaves,
  writtenOut,
} from './sending.ts';
export {
  blanksIn,
  blanksOf,
  blanksOfText,
  type Doing,
  filled,
  isAsking,
  type Own,
  type Shortcut,
  unclearIn,
  usageOf,
  wantedIn,
  withBlanksApart,
} from './shortcuts.ts';
export { PageWords } from './words.ts';
export { types, writeAsking, writeManifest } from './write.ts';
