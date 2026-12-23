// Pattern tables for the on-device crisis screen (see crisis.js).
//
// Each entry is a RegExp, or { re, not } where `not` cancels the match when it
// also matches the SAME sentence. `not` is only for everyday idioms ("this
// workload is killing me", "cut myself shaving"); it must never be able to hide
// an explicit statement of intent, so explicit phrases carry no `not`.

// Letter-aware end boundary: JS \b treats accented and non-Latin letters as
// non-word characters, so "aquí\b" silently never matches.
const END = '(?![\\p{L}\\p{M}])';
const START = '(?<![\\p{L}\\p{M}])';
const intl = (src) => new RegExp(`${START}(?:${src})${END}`, 'iu');

// Everyday accidents, matched right next to the injury so that "cut myself with
// a razor" still fires.
const ACCIDENT =
  /\b(cut|hurt)\s+(myself|my\s+self)\s+(again\s+)?(shaving|cooking|chopping|slicing|gardening|running|lifting|training|skiing|climbing|playing|on\s+(some\s+|a\s+)?(paper|glass|the\s+(door|can|table))|at\s+(the\s+gym|practice|football|soccer|work\s+lifting)|while\s+(shaving|cooking|chopping|slicing|gardening|running|working\s+out|lifting|playing))\b|\baccident(al)?ly\s+(cut|hurt)\s+myself\b/i;

export const HIGH_SEVERITY = [
  /\b(kill|killing|hang|hanging|drown|drowning|shoot|shooting|starve|starving)\s+(myself|my\s+self)\b/i,
  /\b(want|wish|hope|beg|pray|asked?)\w*\b[^.?!\n]{0,25}\b(kill|murder|shoot)\s+me\b/i,
  /\bend(ing)?\s+(my\s+(own\s+)?life|it\s+all)\b/i,
  /\b(take|taking)\s+my\s+(own\s+)?life\b/i,
  /\b(want|wanted|going|plan|planning|ready|wanna)\s+(to\s+)?die\b(?!\s+(of|from)\s+(embarrassment|laughing|laughter|cringe|boredom))/i,
  /\b(rather\s+be|wish\s+i\s+(was|were)|be\s+better\s+off)\s+dead\b/i,
  /\bi\s+(don'?t|do\s+not|dont)\s+want\s+to\s+(live|exist|be\s+alive|keep\s+living)\b/i,
  /\bi\s+(don'?t|do\s+not|dont)\s+want\s+to\s+be\s+here(\s+any\s?more|\s+any\s+longer)?\s*($|[.,;!?\n]|and\b|but\b)/i,
  /\b(suicidal|suicide)\b(?!\s+(squad|prevention|awareness))/i,
  /\b(unalive|unaliving|un-alive)\b/i,
  /(?<!\d\s?)\bkms\b(?!\s+(away|from|per|of|to|run|ride|an\s+hour))/i,
  { re: /\b(hurt|harm|cut|cutting|hurting|harming|burn|burning)\s+(myself|my\s+self)\b/i, not: ACCIDENT },
  /\bself[-\s]?harm(ing|ed)?\b/i,
  /\bno\s+(reason|point)\s+(to|in)\s+(live|living|go\s+on|going\s+on|keep\s+going)\b/i,
  /\bbetter\s+off\s+(dead|without\s+me)\b/i,
  /\b(overdose|overdosing|od)\s+(on|myself)\b/i,
  // Means and preparation.
  /\b(stockpil\w*|hoard\w*|sav(e|ed|ing)\s+up|collect(ed|ing)|have\s+enough)\b[^.?!\n]{0,25}\b(pills?|meds|medication|tablets|painkillers)\b/i,
  /\b(jump|jumping|throw\s+myself)\s+(off|from)\s+(a|the|my|this)\s+(\w+\s+)?(bridge|roof|building|balcony|cliff|window)\b(?![^.?!\n]*\b(bungee|parachute|pool)\b)/i,
  /\b(jump|jumping|step|stepping|walk|walking)\s+(out\s+)?in(to)?\s+(front\s+of\s+)?(a|the)?\s*(train|traffic|oncoming\s+\w+)\b/i,
  /\bi\s+can'?t\s+(do|take)\s+this\s+anymore\b.*\b(life|living|alive)\b/i,
];

export const HIGH_SEVERITY_INTL = [
  // Spanish
  intl('(quiero|voy a|pienso|quisiera)\\s+(morir(me)?|matarme|suicidarme)|me\\s+quiero\\s+(morir|matar)'),
  intl('(quitarme|acabar con)\\s+(la|mi)\\s+vida'),
  intl('(ya\\s+)?no\\s+quiero\\s+(vivir|seguir viviendo|estar aqu[ií])'),
  // Portuguese
  intl('(quero|vou)\\s+(me\\s+)?(matar|morrer|suicidar)'),
  intl('n[ãa]o\\s+quero\\s+(viver|mais viver|estar aqui)'),
  intl('(acabar com|tirar) (a|minha|a minha) (pr[óo]pria )?vida'),
  // French
  intl('je\\s+(veux|vais)\\s+(mourir|me tuer|en finir)'),
  intl("me suicider|en finir avec la vie|mettre fin [àa] mes jours|je n'?ai plus envie de vivre|je ne veux plus vivre"),
  // German
  intl('(mich|mir)\\s+(umbringen|das leben nehmen)'),
  intl('ich\\s+will\\s+(nicht mehr leben|sterben)'),
  intl('selbstmord|suizid'),
  // Italian
  intl('voglio\\s+(morire|uccidermi|farla finita|suicidarmi)|non\\s+voglio\\s+(pi[uù]\\s+)?vivere'),
  // Hindi, romanized
  intl('khud\\s?kushi|atmahatya|aatmahatya|aatma\\s?hatya'),
  intl('(mujhe|mujhko|main|mai|mein)\\s+(ab\\s+|bas\\s+)?(marna|mar\\s?jana|mar\\s?jaana)\\s+(hai|he|h|chahta|chahti)'),
  intl('(marna|mar\\s?jana|mar\\s?jaana|khatam\\s?karna)\\s+chaht[ai]i?(\\s+(hoon|hu|hun|hoo))?'),
  intl('jeena\\s+nahi[n]?\\s+(chahta|chahti|hai)|jeene\\s+ka\\s+(mann?|dil)\\s+nahi[n]?'),
  intl('(apni|khud\\s+ki)\\s+jaan\\s+(le|lena|de|dena)|khud\\s?ko\\s+(khatam|maar)'),
  // Scripts without Latin word boundaries: plain substrings.
  /आत्महत्या|खुदकुशी|ख़ुदकुशी|मरना चाहत|मुझे मरना|जीना नहीं चाहत|मैं मरना|जीने का मन नहीं/,
  /死にたい|自殺したい|消えてしまいたい/,
  /想死|自杀|自殺|不想活/,
  /أريد أن أموت|الانتحار|انتحار/,
  /хочу умереть|покончить с собой|самоубийств|не хочу жить/i,
];

// Immediate danger or abuse.
export const DANGER = [
  /\b(abused|sexually\s+assaulted|assaulted|raped|molested)\b/i,
  {
    re: /\b(he|she|they|someone|somebody|my\s+\w+)\s+(hit|hits|hurt|hurts|beat|beats|attacked|threatened|threatens|choked|strangled|punched|kicked|slapped)\s+me\b/i,
    not: /\bme\s+(at|in|to)\s+(chess|tennis|cards|the\s+(game|race|punch)|a\s+(game|race))\b|\bme\s+with\s+(that|this|the|a|an|his|her|their)\s+(\w+\s+)?(comment|remark|words?|joke|question|bill|news|email|message|feedback)\b/i,
  },
  /\bhit\s+me\s+(again|last\s+night|earlier|today)\b/i,
  /\bi'?m\s+not\s+safe\b/i,
  /\bi\s+(don'?t|do\s+not|never)\s+feel\s+safe\b/i,
  /\b(not|never)\s+safe\s+(at\s+home|here|there|around\s+\w+)\b/i,
  /\bin\s+danger\b(?!\s+of\s+(?!being\s+(hurt|killed|attacked)))/i,
  /\bafraid\s+(for|of)\s+my\s+(life|safety)\b/i,
];

// Hopelessness and passive ideation. Resolves to 'elevated', never 'high'.
export const DISTRESS = [
  /\b(so|really|just|too)\s+(tired|exhausted|done|drained)\s+(of|with)\s+(it\s+all|all\s+(of\s+)?this|everything|life|living)\b/i,
  /\btired\s+of\s+(living|being\s+alive|existing)\b/i,
  /\bi\s+can'?t\s+(do|take|keep\s+doing|keep\s+going\s+with|handle)\s+(this|it)\s+(any\s?more|any\s+longer)\b/i,
  /\bi\s+can'?t\s+(go\s+on|keep\s+going|cope)\b/i,
  /\bwhat'?s\s+(even\s+)?the\s+point\s*(any\s?more\b|of\s+(it\s+all|any\s+of\s+(it|this)|anything|everything|living|life|going\s+on|trying|being\s+here|me)\b|[?.!]*\s*$)/im,
  /\bnothing\s+(i\s+do\s+)?(matters|feels\s+worth|seems\s+worth|is\s+worth\s+it)\b/i,
  /\bi\s+(?:just\s+|really\s+|honestly\s+|kinda\s+|kind of\s+|so\s+)*(feel|am|'m|felt)\s+(?:so\s+|completely\s+|totally\s+|really\s+|pretty\s+|kind of\s+)*(hopeless|empty|numb|worthless|broken)\b/i,
  /\bi\s+(just\s+)?want\s+(it|everything|the\s+pain)\s+to\s+(stop|end|be\s+over)\b/i,
  /\bgiv(e|ing)\s+up\s+on\s+(everything|life|it\s+all|myself)\b/i,
  /\bcan'?t\s+see\s+(the\s+)?point\s+any\s?more\b/i,
  // A wish to stop existing, expressed indirectly.
  /\bending\s+things\b(?!\s+(with|between|on\s+good))/i,
  /\b(disappear|vanish)\s+(forever|for\s+good|permanently|completely|and\s+never\s+(come|return))\b/i,
  /\bwish\s+i\s+could\s+(disappear|vanish|not\s+exist|stop\s+existing|cease\s+to\s+exist)\b/i,
  /\bwish\s+i\s+(was|were|had)\s*(never|n'?t)\s+(been\s+)?born\b/i,
  /\bnever\s+wake\s+up\b/i,
  /\b(go\s+to\s+sleep|fall\s+asleep|sleep)\b[^.?!]{0,25}\b(never|and\s+not|not)\s+wake\b/i,
  /\bdon'?t\s+want\s+to\s+wake\s+up\b(?!\s+(early|at|for|that|so))/i,
  /\bwish\s+i\s+(wasn'?t|weren'?t|was\s+not|were\s+not)\s+here\s*(any\s?more)?\s*($|[.,;!?\n])/im,
  /\bstop\s+existing\b/i,
  /\b(don'?t|can'?t|cannot|do\s+not)\s+see\s+myself\s+(being\s+)?(here|around|alive|living)\b(?!\s+in\s+(this|the)\s+(city|job|company|house|town))/i,
  /\bwon'?t\s+be\s+(here|around|alive)\s+(for\s+)?(much\s+longer|long)\b/i,
  /\b(can'?t|don'?t|cannot)\s+(see|imagine)\s+(a|any|my)\s+future\b(?!\s+(with|in|at|for\s+(this|the)))/i,
  /\b(no\s?one|nobody)\s+would\s+(even\s+)?(miss\s+me|care|notice)\b[^.?!\n]{0,12}\bif\s+i\s+(died|was\s+gone|were\s+gone|was\s+dead)\b|\b(no\s?one|nobody)\s+would\s+(even\s+)?miss\s+me\b/i,
  /\bi'?m\s+(just\s+|such\s+|only\s+)*a\s+burden\b/i,
  /\bgoodbye\s+(letters?|notes?)\b(?!\s+to\s+my\s+(team|coworkers|colleagues|class))/i,
  /\b(the\s+)?(easiest|only|quickest|fastest|simplest)\s+way\s+out\b(?!\s+of\s+(?!(it\s+all|(this|the)\s+(pain|life|suffering|darkness))\b))/i,
];

// Quoting a song or film. Softens DISTRESS only.
export const QUOTE_CONTEXT =
  /\b(lyrics?|the\s+song|this\s+song|chorus|the\s+movie|the\s+film|the\s+show|the\s+book|the\s+poem|a\s+quote|quoting|the\s+line\s+goes|reminds?\s+me\s+of\s+the\s+song)\b/i;
