// Curated municipality aliases — every entry here is a HUMAN-REVIEWED mapping
// from a raw name (as it appears in the workbook) to a canonical municipality
// pcode from the «TOTAL POPULATION» sheet (ADM3 Baladiya PCode). The importer
// never fuzzy-links: a raw name either matches a canonical name after
// normalization, matches an alias listed here, or lands in
// facilityImportIssues as unmatched.
//
// Review basis: the import-run "unmatched" report, checked name-by-name
// against the ADM3 list (Arabic + English names, district, region).
// Names that are NOT in the ADM3 list at all are deliberately absent here and
// stay unmatched: مزدة (Mizdah), زمزم (ZamZam), الداوون (Gasr el Dauun),
// تاورغاء (Tawergha), الجغبوب (Al Jaghbub), Umm Al Aranib — the population
// sheet has 100 rows while the zone sheet claims 101 official municipalities.
//
// Wadi al-Shati reasoning (three ADM3 municipalities: براك الشاطئ Brak,
// إدري الشاطئ Edri, القرضة الشاطئ Gorda): the master sheet uses الشاطئ الشرقي
// (east) / الشاطئ الغربي (west) / القرضة. Adiri lies ~60 km west of Brak, so
// east→Brak, west→Edri, القرضة→Gorda; the zone sheet's "Al-Shati" /
// "West Al-Shati" / "Alghurda" mirror the same three.

export const MUNICIPALITY_ALIASES = {
  // Arabic raw name (from «جميع المرافق الصحية») → Baladiya PCode
  ar: {
    'الشاطئ الشرقي': 'LY031801',   // Brak — براك الشاطئ (see note above)
    'الشاطئ الغربي': 'LY031802',   // Edri — إدري الشاطئ
    'القرضة': 'LY031803',           // Algurdha Ashshati — القرضة الشاطئ
    'طرابلس المركز': 'LY021104',    // Tripoli (central) — طرابلس
    'السواني': 'LY021205',          // Swani Bin Adam — سواني بن آدم
    'اسبيعه': 'LY021204',           // Espeaa — السبيعة
    'الزاوية الجنوب': 'LY021304',   // Janoub Azzawya — الزاوية جنوب
    'الشويرف': 'LY021613',          // Ashshwayrif — الشويريف
  },
  // English raw name (from «integrated health zone» / polyclinic sheets) → PCode
  en: {
    'Qasr al-Akhyar': 'LY021003',           // Qasr Akhyar
    'Gasr Garabulli(Castelverde)': 'LY021004', // Garabolli
    'Khoms': 'LY021001',                    // Alkhums
    'Tarhunah': 'LY021005',                 // Tarhuna
    "Souq Al Jum'aa": 'LY021101',           // Suq Aljumaa
    'Central Tripoli': 'LY021104',          // Tripoli
    'Abu Salim': 'LY021105',                // Abusliem
    'Janzur': 'LY021206',                   // Janzour
    'Al Mayah': 'LY021208',                 // Al Maya
    'Al-Zahra': 'LY021209',                 // Azzahra
    'Espiaa': 'LY021204',                   // Espeaa
    'Sog Al-Khmies Emsihel': 'LY021202',    // Suq Alkhamees (Msehel)
    "Sidi as Sa'is": 'LY021201',            // Sidi Assayeh
    'Al-Swani': 'LY021205',                 // Swani Bin Adam
    'Qaser Bin Ghashir': 'LY021203',        // Qasr Bin Ghasheer
    'Al-ʿAzīzīyah': 'LY021207',             // Al Aziziya
    'Az-Zāwiyah': 'LY021301',               // Azzawya
    'West Zawiyah': 'LY021303',             // Gharb Azzawya
    'Sabratah': 'LY021502',                 // Sabratha
    'Riqdalin': 'LY021505',                 // Rigdaleen
    'Zuwara': 'LY021503',                   // Zwara
    'Zelten': 'LY021506',                   // Ziltun (Zwara district — not Zliten/Misrata)
    'Baten-Aljaba': 'LY020908',             // Baten Aljabal
    'Garyan': 'LY021606',                   // Ghiryan
    "Al Asabi'ah": 'LY021603',              // Alasabaa
    'Kikla': 'LY021607',                    // Kikkla
    'Alshgega': 'LY021612',                 // Ashshgega
    'Zintan': 'LY021602',                   // Azzintan
    'Alruhaibat': 'LY021610',               // Arrhaibat
    'Alrujban': 'LY021608',                 // Arrajban
    'Daher Aljabal': 'LY021614',            // Thaher Aljabal
    'Alriyayna': 'LY021611',                // Arrayayna
    'Nasmah': 'LY021601',                   // Nesma
    'Al Harabah': 'LY020902',               // Alharaba
    'AI Hawamid': 'LY020904',               // Alhawamid (source typo "AI")
    'Gadamis': 'LY020901',                  // Ghadamis
    'Dirj': 'LY020907',                     // Daraj
    'Sirte': 'LY020803',                    // Sirt
    'Gulf of Sidra': 'LY020801',            // Khaleej Assidra
    'Bani Waled': 'LY021404',               // Bani Waleed
    'Jufra': 'LY031701',                    // Aljufra
    'Al-Shati': 'LY031801',                 // Brak (see Wadi al-Shati note)
    'Alghurda': 'LY031803',                 // Algurdha Ashshati
    'West Al-Shati': 'LY031802',            // Edri
    'Albawaniss': 'LY031902',               // Albawanees
    'Awbari': 'LY032003',                   // Ubari
    'Al Ghurayfah': 'LY032002',             // Alghrayfa
    'Qasr Bint Bayyah': 'LY032001',         // Bint Bayya
    'Qatrun': 'LY032202',                   // Algatroun
    'Wadi Otbh': 'LY032205',                // Wadi Etba
    'Traghan': 'LY032203',                  // Taraghin
    'Musaid': 'LY010401',                   // Emsaed
    "Bi'r al Ashhab Al-Shati": 'LY010402',  // Bir Alashhab (Tobruk; source suffix is spurious)
    'Al Qubah': 'LY010103',                 // Alqubba
    'Umm Ar Rizam': 'LY010101',             // Umm arrazam
    'AL-sahel': 'LY010203',                 // Assahel
    'Al Bayda': 'LY010602',                 // Albayda
    'Shahat': 'LY010601',                   // Shahhat
    'Labraq': 'LY010105',                   // Labriq
    'Koubeb': 'LY010104',                   // Alqayqab (Al Qubah listed separately above)
    'Marj': 'LY010202',                     // Almarj
    'Jardas Al Abid': 'LY010201',           // Jardas Alabeed
    'Tocra': 'LY010302',                    // Toukra
    'Al-Abyar': 'LY010301',                 // Alabyar
    'Qaminis': 'LY010305',                  // Gemienis
    'Suluq': 'LY010303',                    // Suloug
    'Ajdabiya': 'LY010504',                 // Ejdabia
    'AL Brega': 'LY010506',                 // Albrayga
    'Awjilah': 'LY010503',                  // Aujala
    'Maradah': 'LY010505',                  // Marada
    'Jikharra': 'LY010501',                 // Ejkherra
    'Al Kufrah': 'LY010701',                // Alkufra
  },
};

// Bumping this forces a new directory version (and browser re-seed) when the
// curation changes without the workbook changing.
export const ALIASES_REVISION = 2;
