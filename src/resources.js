// Bundled crisis resources, available offline.
//
// Numbers checked against the operators' own sites on 2026-12-23, except IN
// (telemanas.mohfw.gov.in unreachable; confirmed from secondary sources),
// US and AU 13 11 14 (long-standing national lines). KIRAN (India) was merged
// into Tele-MANAS in 2024 and must not be reinstated.
// RE-CHECK EVERY RELEASE: a dead helpline is worse than none.
export const RESOURCES_VERIFIED_ON = '2026-12-23';

const FIND = {
  name: 'Anywhere in the world',
  contact: 'findahelpline.com',
  href: 'https://findahelpline.com',
  note: 'Find a free, confidential helpline in your country.',
};

const emergency = (n) => ({
  name: 'If you are in immediate danger',
  contact: `Call ${n}`,
  href: `tel:${n.split(' ')[0]}`,
  note: 'For emergencies that need help right now.',
});
const line = (name, contact, note, href) => ({ name, contact, note, href });
const set = (region, label, lines) => ({ region, label, lines: [...lines, FIND] });

export const RESOURCE_SETS = {
  US: set('US', 'United States', [
    line('988 Suicide & Crisis Lifeline', 'Call or text 988', 'Free, 24/7.', 'tel:988'),
    line('Crisis Text Line', 'Text HOME to 741741', 'Free, 24/7 support by text.', 'sms:741741'),
    emergency('911'),
  ]),
  CA: set('CA', 'Canada', [
    line('9-8-8 Suicide Crisis Helpline', 'Call or text 988', 'Free, 24/7.', 'tel:988'),
    emergency('911'),
  ]),
  GB: set('GB', 'United Kingdom', [
    line('Samaritans', 'Call 116 123', 'Free, 24/7.', 'tel:116123'),
    line('Shout', 'Text SHOUT to 85258', 'Free, 24/7 support by text.', 'sms:85258'),
    emergency('999'),
  ]),
  IE: set('IE', 'Ireland', [
    line('Samaritans', 'Call 116 123', 'Free, 24/7.', 'tel:116123'),
    line('Text About It', 'Text TALK to 50808', 'Free, 24/7 support by text.', 'sms:50808'),
    emergency('112 or 999'),
  ]),
  AU: set('AU', 'Australia', [
    line('Lifeline', 'Call 13 11 14', '24/7 crisis support.', 'tel:131114'),
    line('Lifeline text', 'Text 0477 13 11 14', '24/7 support by text.', 'sms:0477131114'),
    line('Beyond Blue', 'Call 1300 22 4636', '24/7 support.', 'tel:1300224636'),
    emergency('000'),
  ]),
  NZ: set('NZ', 'New Zealand', [
    line('1737 Need to Talk?', 'Call or text 1737', 'Free, 24/7.', 'tel:1737'),
    emergency('111'),
  ]),
  IN: set('IN', 'India', [
    line('Tele-MANAS', 'Call 14416', 'Free, 24/7, government helpline in many Indian languages.', 'tel:14416'),
    line('iCall', 'Call 9152987821', 'Counselling, Mon–Sat, 8 am – 9 pm.', 'tel:9152987821'),
    emergency('112'),
  ]),
  DE: set('DE', 'Germany', [
    line('TelefonSeelsorge', 'Call 0800 111 0 111', 'Free, day and night.', 'tel:08001110111'),
    emergency('112'),
  ]),
  FR: set('FR', 'France', [
    line('3114', 'Call 3114', 'Free national suicide prevention line, 24/7.', 'tel:3114'),
    emergency('112'),
  ]),
  ES: set('ES', 'Spain', [
    line('Línea 024', 'Call 024', 'Free, 24/7.', 'tel:024'),
    emergency('112'),
  ]),
  BR: set('BR', 'Brazil', [
    line('CVV', 'Call 188', 'Free, 24/7.', 'tel:188'),
    emergency('192'),
  ]),
  INTL: set('INTL', 'Somewhere else', [
    line('Befrienders Worldwide', 'befrienders.org', 'Emotional support helplines worldwide.', 'https://befrienders.org'),
    line('If you are in immediate danger', 'Call your local emergency number', 'For emergencies that need help right now.', ''),
  ]),
};

/** For the Settings picker. */
export const REGIONS = Object.values(RESOURCE_SETS).map(({ region, label }) => ({ region, label }));

// Zones that settle the country. Time zone beats browser language: a person in
// Delhi with an en-US browser needs Indian numbers. Ambiguous zones are absent.
/** @type {[RegExp, string][]} */
const ZONE_REGION = [
  [/^Asia\/(Kolkata|Calcutta)$/, 'IN'],
  [/^Europe\/London$/, 'GB'],
  [/^Europe\/Dublin$/, 'IE'],
  [/^Europe\/(Berlin|Busingen)$/, 'DE'],
  [/^Europe\/Paris$/, 'FR'],
  [/^(Europe\/Madrid|Atlantic\/Canary|Africa\/Ceuta)$/, 'ES'],
  [/^Australia\//, 'AU'],
  [/^(Pacific\/(Auckland|Chatham))$/, 'NZ'],
  [/^America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Manaus|Belem|Cuiaba|Campo_Grande|Maceio|Porto_Velho|Rio_Branco|Boa_Vista|Araguaina|Santarem|Eirunepe|Noronha)$/, 'BR'],
  [/^America\/(Toronto|Vancouver|Montreal|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Moncton|Whitehorse|Yellowknife|Iqaluit)$/, 'CA'],
  [/^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Juneau|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+)|Pacific\/Honolulu)$/, 'US'],
];

/**
 * Best guess at the person's country. When the time zone is a real place we do
 * not recognise, prefer the international set over a wrong national one.
 * @param {string} [timeZone]
 * @param {string} [locale]
 */
export function detectRegion(timeZone, locale) {
  const zone = ZONE_REGION.find(([re]) => re.test(timeZone || ''));
  if (zone) return zone[1];
  if (timeZone && timeZone.includes('/') && !timeZone.startsWith('Etc/')) return 'INTL';
  const region = (locale || '').split('-').pop()?.toUpperCase() || '';
  return RESOURCE_SETS[region] ? region : 'INTL';
}

/** @param {string} regionOrLocale "GB" or "en-GB" */
export function resolveResources(regionOrLocale) {
  const region = (regionOrLocale || '').split('-').pop()?.toUpperCase() || '';
  return RESOURCE_SETS[region] || RESOURCE_SETS.INTL;
}
