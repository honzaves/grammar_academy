const TOPICS = {
  es: {
    A1: [
      { id: "es_a1_1",  title: "Articles (el/la/un/una)",           desc: "Definite and indefinite articles; grammatical gender; contractions al and del" },
      { id: "es_a1_2",  title: "Ser vs Estar",                      desc: "Two verbs for 'to be' — permanent vs temporary states" },
      { id: "es_a1_3",  title: "Present Tense (-ar/-er/-ir)",       desc: "Regular conjugation; key irregulars (ir, tener, hacer)" },
      { id: "es_a1_4",  title: "Noun Gender & Adjective Agreement", desc: "Masculine/feminine endings; singular and plural agreement" },
      { id: "es_a1_5",  title: "Question Words",                    desc: "qué, quién, dónde, cuándo, cómo, por qué, cuánto" },
      { id: "es_a1_6",  title: "Negation & Basic Sentence Order",   desc: "No + verb; subject–verb–object word order" },
      { id: "es_a1_7",  title: "Prepositions of Place",             desc: "delante de, detrás de, encima de, debajo de, dentro de, fuera de, entre, al lado de" },
      { id: "es_a1_8",  title: "Personal Pronouns",                 desc: "yo/tú/él/ella/usted/nosotros/vosotros/ellos/ustedes; when to omit them (pro-drop); tú vs usted register; vosotros vs ustedes" },
      { id: "es_a1_9",  title: "Tener Expressions & Hay",           desc: "tener + noun (tener frío, sed, miedo, razón, prisa); tener que + infinitive; hay and no hay" },
      { id: "es_a1_10", title: "Demonstratives",                    desc: "este/ese/aquel and their gender/number agreement; near/mid/far distance; este libro vs ese vs aquel" },
    ],
    A2: [
      { id: "es_a2_1",  title: "Preterite Tense",                   desc: "Completed past actions; irregular stems (fui, tuve, hice)" },
      { id: "es_a2_2",  title: "Imperfect Tense",                   desc: "Habits and states in the past; contrast with preterite" },
      { id: "es_a2_3",  title: "Reflexive Verbs",                   desc: "Verbs with se; daily routine (levantarse, ducharse)" },
      { id: "es_a2_4",  title: "Gustar & Similar Verbs",            desc: "encantar, molestar, parecer, doler — indirect object structure" },
      { id: "es_a2_5",  title: "Por vs Para",                       desc: "Purpose, cause, duration, exchange, deadlines" },
      { id: "es_a2_6",  title: "Direct & Indirect Object Pronouns", desc: "lo/la/le placement; double pronoun combinations" },
      { id: "es_a2_7",  title: "Stem-changing Verbs",               desc: "e→ie (querer, pensar, entender), o→ue (poder, volver, dormir), e→i (pedir, servir); the boot pattern" },
      { id: "es_a2_8",  title: "Ir a + Infinitive",                 desc: "Near future: voy a comer, vas a salir; contrast with present tense and simple future; common time expressions" },
      { id: "es_a2_9",  title: "Comparatives & Superlatives",       desc: "más/menos + adj + que; tan + adj + como; irregular forms (mejor/peor/mayor/menor); absolute superlative -ísimo" },
      { id: "es_a2_10", title: "Commands (Imperativo)",             desc: "Affirmative tú (habla, come, vive) and usted/ustedes; irregular imperative forms (ten, ven, sé, di, haz); negative commands; pronoun attachment" },
      { id: "es_a2_11", title: "Possessive Adjectives & Pronouns",  desc: "Unstressed mi/tu/su/nuestro/vuestro; stressed forms mío/tuyo/suyo; ambiguity of su and how to resolve it" },
      { id: "es_a2_12", title: "Verbal Periphrases",                desc: "acabar de + inf (just done); volver a + inf (again); dejar de + inf (stop); empezar a/ponerse a + inf (start); seguir + gerundio (keep doing)" },
      { id: "es_a2_13", title: "Adverbs of Manner (-mente)",        desc: "Forming adverbs from adjectives (rápido → rápidamente); double-adverb rule; position in the sentence; degree adverbs muy/bastante/demasiado" },
    ],
    B1: [
      { id: "es_b1_1",  title: "Present Subjunctive",               desc: "Wishes, emotions, doubt; querer que, esperar que, dudar que" },
      { id: "es_b1_2",  title: "Future & Conditional Tenses",       desc: "Simple future; conditional for hypotheticals and politeness" },
      { id: "es_b1_3",  title: "Present Perfect",                   desc: "haber + participio; relevance to present vs preterite" },
      { id: "es_b1_4",  title: "Relative Clauses",                  desc: "que, quien, donde, el cual; restrictive vs non-restrictive" },
      { id: "es_b1_5",  title: "Ser vs Estar — Advanced",           desc: "Adjectives that change meaning; passive voice with ser" },
      { id: "es_b1_6",  title: "Gerund & Progressive Constructions", desc: "estar + gerundio for ongoing action; llevar/seguir/ir/venir + gerundio for continuity; gerund as adverb of manner" },
      { id: "es_b1_7",  title: "Pluperfect (Pluscuamperfecto)",     desc: "había + participio; events prior to a past reference point; sequencing with preterite and imperfect" },
      { id: "es_b1_8",  title: "Impersonal Se",                     desc: "Se + 3rd person for general truths (se dice, se puede, se vende); contrast with reflexive se and passive se construido" },
      { id: "es_b1_9",  title: "Temporal & Concessive Clauses",     desc: "cuando/mientras/hasta que/en cuanto + subjunctive (future) vs indicative (past/habitual); aunque + subjunctive (uncertain) vs indicative (acknowledged)" },
    ],
    B2: [
      { id: "es_b2_1",  title: "Imperfect Subjunctive",             desc: "Si clauses (type 2/3); ojalá; como si; formal requests" },
      { id: "es_b2_2",  title: "Passive Voice",                     desc: "Ser + participio; reflexive passive (se construye); agent with por" },
      { id: "es_b2_3",  title: "Reported Speech",                   desc: "Indirect speech; tense backshift; reporting verbs" },
      { id: "es_b2_4",  title: "All Conditional Types",             desc: "Zero, first, second, third and mixed conditionals" },
      { id: "es_b2_5",  title: "Perfect Subjunctive Tenses",        desc: "Present perfect subjunctive (haya + participio); past perfect subjunctive (hubiera + participio); sequence of tenses in complex clauses" },
      { id: "es_b2_6",  title: "Purpose & Conditional Conjunctions", desc: "para que/a fin de que (purpose); siempre que/con tal de que (provided that); a menos que/sin que + subjunctive" },
      { id: "es_b2_7",  title: "Infinitive vs Subjunctive",         desc: "Same-subject infinitive vs different-subject subjunctive; after es + adjective (es importante hacer/que hagas); after prepositions" },
    ],
    C1: [
      { id: "es_c1_1",  title: "Advanced Subjunctive Clauses",      desc: "Relative clauses with subjunctive (busco algo que sea); subjunctive after impersonal expressions; sequence of tenses in multi-clause sentences" },
      { id: "es_c1_2",  title: "Discourse Markers",                 desc: "sin embargo, no obstante, a pesar de, dado que, es decir" },
      { id: "es_c1_3",  title: "Register & Style",                  desc: "Formal/informal registers; written vs spoken differences" },
      { id: "es_c1_4",  title: "Nominalizations & Abstract Register", desc: "Gerund/infinitive as nominal heads; el hecho de que + subjunctive; lo + adjective (lo importante, lo difícil); formal written style" },
      { id: "es_c1_5",  title: "Complex Prepositional Connectors",  desc: "a partir de, a raíz de, en cuanto a, a diferencia de, con respecto a, con vistas a; contrast with simpler equivalents" },
    ],
    C2: [
      { id: "es_c2_1",  title: "Literary & Rhetorical Devices",     desc: "Inversion, ellipsis, nominalization; literary subjunctive" },
      { id: "es_c2_2",  title: "Lexical Nuance",                    desc: "Near-synonyms; subtle pragmatic and semantic contrasts" },
      { id: "es_c2_3",  title: "Archaic & Literary Tenses",         desc: "Pretérito anterior (hubo llegado); future subjunctive (lo que fuere); -ra vs -se subjunctive forms in literary prose" },
    ],
  },
  fr: {
    A1: [
      { id: "fr_a1_1", title: "Articles (le/la/les/un/une/des)",   desc: "Definite, indefinite, partitive articles; du/au contractions" },
      { id: "fr_a1_2", title: "Être & Avoir",                      desc: "Core irregular verbs — to be / to have; common expressions" },
      { id: "fr_a1_3", title: "Present Tense",                     desc: "-er, -ir, -re verbs; key irregulars (aller, faire, prendre)" },
      { id: "fr_a1_4", title: "Noun Gender & Adjective Agreement", desc: "Masculine/feminine; adjective position and agreement rules" },
      { id: "fr_a1_5", title: "Negation (ne…pas)",                 desc: "Basic negation; ne…jamais, ne…rien, ne…plus" },
      { id: "fr_a1_6", title: "Question Formation",                desc: "Intonation, est-ce que, inversion; question words" },
    ],
    A2: [
      { id: "fr_a2_1", title: "Passé Composé",                     desc: "avoir/être + past participle; irregular participles; agreement" },
      { id: "fr_a2_2", title: "Imparfait",                         desc: "Background, habits, states; contrast with passé composé" },
      { id: "fr_a2_3", title: "Adjective Placement",               desc: "BANGS adjectives; meaning shifts by position" },
      { id: "fr_a2_4", title: "Object Pronouns",                   desc: "Direct/indirect (le/la/lui/leur), y, en — order and placement" },
      { id: "fr_a2_5", title: "Reflexive & Pronominal Verbs",      desc: "se lever, se souvenir; past participle agreement" },
    ],
    B1: [
      { id: "fr_b1_1", title: "Subjonctif Présent",                desc: "After vouloir que, bien que, pour que, avant que, il faut que" },
      { id: "fr_b1_2", title: "Futur Simple & Conditionnel",       desc: "Future conjugation; conditional for hypotheticals and politeness" },
      { id: "fr_b1_3", title: "Relative Pronouns",                 desc: "qui, que, dont, où; lequel and its forms" },
      { id: "fr_b1_4", title: "Plus-que-parfait",                  desc: "Pluperfect for events prior to another past event" },
    ],
    B2: [
      { id: "fr_b2_1", title: "Subjonctif Passé",                  desc: "Past subjunctive; sequence of tenses with subjunctive" },
      { id: "fr_b2_2", title: "Passive Voice",                     desc: "être + past participle; de vs par for agents" },
      { id: "fr_b2_3", title: "Reported Speech",                   desc: "Indirect speech; tense backshift; reporting verbs" },
      { id: "fr_b2_4", title: "Gerund & Participle",               desc: "En + gérondif; present participle vs adjective" },
    ],
    C1: [
      { id: "fr_c1_1", title: "Register & Stylistic Variation",    desc: "Formal, literary, familiar; register-appropriate choices" },
      { id: "fr_c1_2", title: "Argumentation & Connectors",        desc: "Structuring complex written and spoken arguments" },
    ],
    C2: [
      { id: "fr_c2_1", title: "Literary Grammar",                  desc: "Passé simple, subjonctif imparfait; literary inversion" },
      { id: "fr_c2_2", title: "Lexical Precision",                 desc: "Synonyms, connotation, register-sensitive word choice" },
    ],
  },
  de: {
    A1: [
      { id: "de_a1_1", title: "Der/Die/Das — Articles & Gender",   desc: "Three grammatical genders; definite and indefinite articles" },
      { id: "de_a1_2", title: "Present Tense (Präsens)",           desc: "Regular conjugation; sein, haben, werden; common irregulars" },
      { id: "de_a1_3", title: "Nominative & Accusative Cases",     desc: "Subject and direct object; article changes per case" },
      { id: "de_a1_4", title: "Word Order (V2 Rule)",              desc: "Verb-second in main clauses; yes/no and W-questions" },
      { id: "de_a1_5", title: "Negation (nicht / kein)",           desc: "Nicht vs kein; position of nicht in the sentence" },
    ],
    A2: [
      { id: "de_a2_1", title: "Dative Case",                       desc: "Indirect object; dative prepositions (mit, bei, nach, von, zu)" },
      { id: "de_a2_2", title: "Modal Verbs",                       desc: "können, müssen, wollen, dürfen, sollen, mögen" },
      { id: "de_a2_3", title: "Perfekt (Conversational Past)",     desc: "haben/sein + past participle; strong and weak verbs" },
      { id: "de_a2_4", title: "Separable & Inseparable Verbs",    desc: "Trennbare/untrennbare Verben; prefix position rules" },
      { id: "de_a2_5", title: "Adjective Endings",                 desc: "Weak, strong and mixed declension across all cases" },
    ],
    B1: [
      { id: "de_b1_1", title: "Genitive Case",                     desc: "Possession; genitive prepositions (wegen, trotz, während)" },
      { id: "de_b1_2", title: "Konjunktiv II",                     desc: "Hypothetical; polite requests; würde + infinitive" },
      { id: "de_b1_3", title: "Passive Voice",                     desc: "werden-passive (process) vs sein-passive (state); von-agent" },
      { id: "de_b1_4", title: "Subordinate Clauses",               desc: "weil, dass, wenn, obwohl, damit, als — verb moves to end" },
    ],
    B2: [
      { id: "de_b2_1", title: "Konjunktiv I (Reported Speech)",    desc: "Indirect speech in newspapers and formal writing" },
      { id: "de_b2_2", title: "Partizipialkonstruktionen",         desc: "Extended participial phrases replacing relative clauses" },
      { id: "de_b2_3", title: "Discourse Particles",               desc: "ja, doch, mal, eben, halt, eigentlich — pragmatic force" },
    ],
    C1: [
      { id: "de_c1_1", title: "Complex Clause Architecture",       desc: "Multi-embedded clauses; infinitive and zu-constructions" },
      { id: "de_c1_2", title: "Nominalstil",                       desc: "Nominalization; verbal-to-noun-heavy academic style" },
    ],
    C2: [
      { id: "de_c2_1", title: "Stilistik & Rhetorik",              desc: "Rhetorical devices; elevated register; official written German" },
    ],
  },
  pt: {
    A1: [
      { id: "pt_a1_1", title: "Articles (o/a/os/as/um/uma)",       desc: "Definite and indefinite articles; contraction (do/no/ao)" },
      { id: "pt_a1_2", title: "Ser vs Estar",                       desc: "Permanent identity vs temporary state; differences from Spanish" },
      { id: "pt_a1_3", title: "Present Tense (-ar/-er/-ir)",        desc: "Regular conjugation; key irregulars (ser, estar, ter, ir, fazer)" },
      { id: "pt_a1_4", title: "Noun Gender & Adjective Agreement",  desc: "Masculine/feminine; singular/plural agreement patterns" },
      { id: "pt_a1_5", title: "Question Words & Word Order",        desc: "Quem, o quê, onde, quando, como, por quê; intonation questions" },
    ],
    A2: [
      { id: "pt_a2_1", title: "Pretérito Perfeito",                 desc: "Completed past (fui, tive, fiz); regular and irregular forms" },
      { id: "pt_a2_2", title: "Pretérito Imperfeito",               desc: "Habits and background states in the past" },
      { id: "pt_a2_3", title: "Por vs Para",                        desc: "Purpose, cause, duration, exchange, destination" },
      { id: "pt_a2_4", title: "Object Pronouns",                    desc: "Direct/indirect placement; European vs Brazilian differences" },
      { id: "pt_a2_5", title: "Reflexive Verbs",                    desc: "Verbs with se; placement rules (BP vs EP)" },
    ],
    B1: [
      { id: "pt_b1_1", title: "Conjuntivo Presente",                desc: "Subjunctive after querer que, esperar que, embora, para que" },
      { id: "pt_b1_2", title: "Personal Infinitive",                desc: "Portugal's unique inflected infinitive — form and when to use it" },
      { id: "pt_b1_3", title: "Future & Conditional",               desc: "Simple future; conditional; mesoclitic pronouns (EP)" },
      { id: "pt_b1_4", title: "Relative Clauses",                   desc: "que, quem, onde, cujo — restrictive and non-restrictive" },
    ],
    B2: [
      { id: "pt_b2_1", title: "Conjuntivo Imperfeito & Futuro",     desc: "Past and future subjunctive; si clauses" },
      { id: "pt_b2_2", title: "Passive Voice",                      desc: "ser + participio; reflexive passive with se" },
      { id: "pt_b2_3", title: "European vs Brazilian Portuguese",   desc: "Key grammatical differences in pronouns, placement, vocabulary" },
    ],
    C1: [
      { id: "pt_c1_1", title: "Register & Formal Style",            desc: "Written academic Portuguese; formal connectors" },
      { id: "pt_c1_2", title: "Discourse Markers",                  desc: "no entanto, contudo, ademais, visto que, embora" },
    ],
    C2: [
      { id: "pt_c2_1", title: "Literary Grammar & Style",           desc: "Literary tenses; rhetorical devices; elevated register" },
    ],
  },
  zh: {
    A1: [
      { id: "zh_a1_0", title: "Writing System: Pinyin & Tones",    desc: "The romanisation system; four tones + neutral tone; tone sandhi", writing_system: true },
      { id: "zh_a1_1", title: "Writing System: Basic Characters",  desc: "Strokes, stroke order, radicals, and the 150 most common characters", writing_system: true },
      { id: "zh_a1_2", title: "Basic Sentence Structure (SVO)",    desc: "Subject–verb–object order; topicalisation; time-before-verb rule" },
      { id: "zh_a1_3", title: "Pronouns & 是 (shì)",               desc: "Personal pronouns (我你他她它); identity sentences with 是" },
      { id: "zh_a1_4", title: "Measure Words (量词)",               desc: "Essential measure words: 个, 本, 张, 条, 只, 件, 双, 杯" },
      { id: "zh_a1_5", title: "Questions (吗/呢) & Negation (不/没)", desc: "Yes/no questions; A-not-A questions; 不 vs 没 negation" },
    ],
    A2: [
      { id: "zh_a2_1", title: "Aspect Particle 了 (le)",            desc: "Completed action 了; sentence-final 了 for new situation; common errors" },
      { id: "zh_a2_2", title: "Aspect Particles 过 & 着",           desc: "Past experience 过; ongoing state/continuous action 着" },
      { id: "zh_a2_3", title: "Location & Existence (在/有)",        desc: "在 for location; 有 for existence; place–verb order" },
      { id: "zh_a2_4", title: "Comparison (比) & Degree Adverbs",   desc: "比 comparisons; 更, 最; 非常, 太, 有点 degree words" },
      { id: "zh_a2_5", title: "Time Expressions & Duration",        desc: "Time word placement; duration complements (了…了); 从…到" },
    ],
    B1: [
      { id: "zh_b1_1", title: "把 (bǎ) Construction",              desc: "Disposal construction — object before verb with result; constraints" },
      { id: "zh_b1_2", title: "Resultative Complements",           desc: "Verb + result: 做完, 听懂, 写好, 找到, 拿走, 学会" },
      { id: "zh_b1_3", title: "Potential Complements (得/不)",      desc: "得 and 不 between verb and complement: 做得完 / 做不完" },
      { id: "zh_b1_4", title: "Passive Voice (被 bèi)",            desc: "被 for adversative passives; passive without marking" },
      { id: "zh_b1_5", title: "Complex Sentences & Connectors",    desc: "因为…所以, 虽然…但是, 如果…就, 不但…而且, 只有…才" },
    ],
    B2: [
      { id: "zh_b2_1", title: "Directional Complements",           desc: "Simple and complex: 上来, 下去, 进来, 出去, 起来, 过去" },
      { id: "zh_b2_2", title: "Advanced Connectors",               desc: "尽管, 即使, 只要, 除非, 宁可…也不, 与其…不如" },
      { id: "zh_b2_3", title: "Formal Written Chinese",            desc: "Written style markers; patterns in news, essays and official text" },
    ],
    C1: [
      { id: "zh_c1_1", title: "Chéngyǔ (成语) — Four-Character Idioms", desc: "Common idioms, their stories, and correct contextual usage" },
      { id: "zh_c1_2", title: "Written vs Spoken Register (书面/口语)", desc: "Formal patterns vs colloquial forms; register-sensitive choices" },
    ],
    C2: [
      { id: "zh_c2_1", title: "Classical Chinese in Modern Use",   desc: "文言 patterns surviving in formal writing; literary allusions" },
    ],
  },
  ja: {
    A1: [
      { id: "ja_a1_0", title: "Writing System: Hiragana",          desc: "All 46 hiragana; dakuten; combination sounds (きゃ, しゅ…)", writing_system: true },
      { id: "ja_a1_1", title: "Writing System: Katakana",          desc: "All 46 katakana; loan word patterns; long vowels; when katakana is used", writing_system: true },
      { id: "ja_a1_2", title: "Writing System: Kanji Introduction", desc: "How kanji work; on/kun readings; the first 100 essential kanji", writing_system: true },
      { id: "ja_a1_3", title: "です・ます Polite Form",             desc: "Polite present/past affirmative and negative for verbs and adjectives" },
      { id: "ja_a1_4", title: "Core Particles は・が・を・に・で・へ", desc: "Topic, subject, object, direction/time, location/means, direction" },
      { id: "ja_a1_5", title: "い-Adjectives & な-Adjectives",      desc: "Two adjective classes; present/past affirmative and negative" },
      { id: "ja_a1_6", title: "Demonstratives (この/その/あの/どの)", desc: "Ko-so-a-do system; これ/それ/あれ; location words" },
    ],
    A2: [
      { id: "ja_a2_1", title: "て-Form & Its Uses",                desc: "Connecting clauses; てください; ている for ongoing/resultant states" },
      { id: "ja_a2_2", title: "Past Tense (た-Form)",              desc: "Plain past for all verb groups; polite past; た-form uses" },
      { id: "ja_a2_3", title: "Potential Form (〜られる/できる)",   desc: "Expressing ability; できる for acquired and general skills" },
      { id: "ja_a2_4", title: "Giving & Receiving (あげる/くれる/もらう)", desc: "Three verbs of giving; directional use with て-form" },
      { id: "ja_a2_5", title: "Nominalisation (の & こと)",         desc: "Turning verb phrases into nouns; の vs こと usage rules" },
    ],
    B1: [
      { id: "ja_b1_1", title: "Conditionals (たら/ば/と/なら)",     desc: "Four conditional patterns and their distinct nuances and constraints" },
      { id: "ja_b1_2", title: "Passive Voice (〜られる)",           desc: "Direct, indirect and adversative passive; nuance differences" },
      { id: "ja_b1_3", title: "Causative (〜させる) & Causative-Passive", desc: "Making/letting; suffering causative-passive form" },
      { id: "ja_b1_4", title: "Reasons & Contrast (から/ので/のに/が/けど)", desc: "Reason and concession nuances" },
    ],
    B2: [
      { id: "ja_b2_1", title: "Keigo: Sonkeigo (尊敬語)",          desc: "Respectful forms for others' actions — おっしゃる, いらっしゃる, なさる" },
      { id: "ja_b2_2", title: "Keigo: Kenjōgo (謙譲語)",           desc: "Humble forms for own actions — 申す, いたす, 参る, いただく" },
      { id: "ja_b2_3", title: "Advanced Sentence-Ending Patterns", desc: "〜わけだ, 〜はずだ, 〜ものだ, 〜ことになっている, 〜に決まっている" },
    ],
    C1: [
      { id: "ja_c1_1", title: "Formal Written Style (である調)",    desc: "Academic and official Japanese; differences from です/ます style" },
      { id: "ja_c1_2", title: "Advanced Modality",                 desc: "〜にすぎない, 〜に違いない, 〜ざるを得ない, 〜かねない, 〜得る" },
    ],
    C2: [
      { id: "ja_c2_1", title: "Classical Japanese in Modern Text", desc: "文語 grammar patterns surviving in fixed modern expressions and literature" },
    ],
  },
  ko: {
    A1: [
      { id: "ko_a1_0", title: "Writing System: Hangul Consonants", desc: "14 basic + 5 double consonants — names, sounds, aspirated vs plain", writing_system: true },
      { id: "ko_a1_1", title: "Writing System: Hangul Vowels & Syllable Blocks", desc: "21 vowels; how consonant+vowel+coda combine into syllable blocks", writing_system: true },
      { id: "ko_a1_2", title: "SOV Structure & Politeness Levels", desc: "Subject–object–verb order; 해요체 vs 합쇼체; when to use each" },
      { id: "ko_a1_3", title: "Topic & Subject Particles (은/는, 이/가)", desc: "The crucial contrast between topic marker and subject marker" },
      { id: "ko_a1_4", title: "Object Particle (을/를) & Present Tense", desc: "Direct object marking; present -아요/-어요 verb endings" },
      { id: "ko_a1_5", title: "이다 (to be) & 있다/없다 (existence)", desc: "Copula and existence verbs; negation with 아니다 and 없다" },
    ],
    A2: [
      { id: "ko_a2_1", title: "Past Tense (았/었어요)",             desc: "Past formation; vowel harmony; irregular verb stems" },
      { id: "ko_a2_2", title: "Connective Endings (고, 서, 지만, 는데)", desc: "And, so/after, but, background — core connective endings" },
      { id: "ko_a2_3", title: "Location Particles (에, 에서, 로/으로)", desc: "Static location vs action location; direction and means with 로" },
      { id: "ko_a2_4", title: "Want & Can (고 싶다 / ㄹ 수 있다)", desc: "Expressing desires and abilities; negation patterns" },
      { id: "ko_a2_5", title: "Two Number Systems",                desc: "Sino-Korean vs native Korean numbers; which system to use when" },
    ],
    B1: [
      { id: "ko_b1_1", title: "Conditional (면/으면) & Future -겠-", desc: "If-clauses; -겠- for intention, inference and politeness" },
      { id: "ko_b1_2", title: "Relative Clauses (verb + noun)",    desc: "Modifying nouns: 먹는 (present), 먹은 (past), 먹을 (future)" },
      { id: "ko_b1_3", title: "Passive Voice",                     desc: "Morphological passives (이/히/리/기); periphrastic 어지다" },
      { id: "ko_b1_4", title: "Reported Speech (다고/라고 하다)",   desc: "Indirect quotation for statements, questions, and commands" },
    ],
    B2: [
      { id: "ko_b2_1", title: "Honorific Speech System (존댓말)",  desc: "Full honorific system; subject honorifics (시) and object honorifics" },
      { id: "ko_b2_2", title: "Causative Constructions",           desc: "이/히/리/기/우/추 causatives; analytical -게 하다" },
      { id: "ko_b2_3", title: "Advanced Connective Endings",       desc: "-ㄹ수록, -더니, -느라고, -고서야, -다가 — advanced nuance" },
    ],
    C1: [
      { id: "ko_c1_1", title: "Written vs Spoken Korean",          desc: "Formal written patterns; news and academic style markers" },
      { id: "ko_c1_2", title: "Nuanced Sentence-Final Endings",    desc: "-잖아요, -거든요, -더라고요, -는걸요 — pragmatic meaning" },
    ],
    C2: [
      { id: "ko_c2_1", title: "Classical & Literary Korean",       desc: "한문 (Sino-Korean) influences; literary and poetic grammatical forms" },
    ],
  },
  ru: {
    A1: [
      { id: "ru_a1_0", title: "Writing System: Cyrillic Alphabet", desc: "33 letters — block and cursive forms, pronunciation, hard/soft consonants", writing_system: true },
      { id: "ru_a1_1", title: "Writing System: Stress & Vowel Reduction", desc: "Stress marks; unstressed о→а, е/я→и; why stress matters for pronunciation", writing_system: true },
      { id: "ru_a1_2", title: "Grammatical Gender (m/f/n)",        desc: "Three genders; noun endings as gender clues; pronoun agreement" },
      { id: "ru_a1_3", title: "Nominative Case & Present Tense",   desc: "Subject case; 1st and 2nd conjugation; быть absent in present" },
      { id: "ru_a1_4", title: "Pronouns & Adjective Agreement",    desc: "Personal pronouns; adjective agreement in gender, number, case" },
      { id: "ru_a1_5", title: "Negation with не & нет",            desc: "не before verbs/adjectives; нет + genitive for absence" },
    ],
    A2: [
      { id: "ru_a2_1", title: "Accusative & Genitive Cases",       desc: "Direct object; negation genitive; quantity expressions (много, мало)" },
      { id: "ru_a2_2", title: "Past Tense (gender agreement)",     desc: "Past tense -л/-ла/-ло/-ли; gender and number agreement" },
      { id: "ru_a2_3", title: "Dative & Instrumental Cases",       desc: "Indirect object; accompaniment with с; instrument/means" },
      { id: "ru_a2_4", title: "Prepositional Case",                desc: "Location (в/на + prepositional); topic expressions (о + prep)" },
      { id: "ru_a2_5", title: "Motion Verbs (идти / ходить)",      desc: "Unidirectional vs multidirectional; prefixed motion verbs; transport" },
    ],
    B1: [
      { id: "ru_b1_1", title: "Verbal Aspect: Introduction",       desc: "Perfective vs imperfective — the single most important Russian concept" },
      { id: "ru_b1_2", title: "Aspect in Past, Future & Imperative", desc: "How aspect changes meaning across tenses, infinitives and commands" },
      { id: "ru_b1_3", title: "Full Case Declension System",       desc: "All 6 cases for nouns, adjectives and pronouns — patterns and exceptions" },
      { id: "ru_b1_4", title: "Short-form Adjectives & Predicatives", desc: "Short adjectives as predicates; рад, готов, должен, нужен, виден" },
    ],
    B2: [
      { id: "ru_b2_1", title: "Participles (active & passive)",    desc: "Present/past active participles; short and long passive participles" },
      { id: "ru_b2_2", title: "Gerunds (Деепричастие)",            desc: "Imperfective and perfective gerunds; stylistic use in formal writing" },
      { id: "ru_b2_3", title: "Reported Speech & Subjunctive (бы)", desc: "Indirect speech; чтобы clauses; contrary-to-fact conditionals" },
    ],
    C1: [
      { id: "ru_c1_1", title: "Formal Written Russian",            desc: "Official/business style; nominal constructions; bureaucratic patterns" },
      { id: "ru_c1_2", title: "Advanced Aspect & Prefixes",        desc: "Prefixes and aspect formation; determinate/indeterminate verb pairs" },
    ],
    C2: [
      { id: "ru_c2_1", title: "Literary Russian & Stylistics",     desc: "Poetic syntax; archaic forms; rhetorical devices in Russian prose" },
    ],
  },
};

export function getTopics(langCode) {
  return TOPICS[langCode] || {};
}

export default TOPICS;
