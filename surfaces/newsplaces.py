# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Where a story is, by the places its words name: countries (by their capital, or their middle where that is the better
place to look), and cities in the news. A table kept here, so nothing is asked of anyone. Names are matched whole and
as written, capitals and all: "Turkey" is a country, "turkey" is dinner.
"""

from __future__ import annotations

import re
from math import cos, radians, sin

#: name | latitude | longitude | its people's word and what else says the place
COUNTRIES = """
Afghanistan|34.5|69.2|Afghan,Afghans,Taliban
Albania|41.3|19.8|Albanian
Algeria|36.7|3.1|Algerian
Angola|-8.8|13.2|Angolan
Argentina|-34.6|-58.4|Argentine,Argentinian,Milei
Armenia|40.2|44.5|Armenian
Australia|-33.0|146.0|Australian,Australians
Austria|48.2|16.4|Austrian
Azerbaijan|40.4|49.9|Azerbaijani,Azeri
Bahamas|25.0|-77.4|Bahamian
Bahrain|26.2|50.6|Bahraini
Bangladesh|23.8|90.4|Bangladeshi
Belarus|53.9|27.6|Belarusian,Lukashenko
Belgium|50.8|4.4|Belgian
Belize|17.3|-88.8|Belizean
Benin|6.5|2.6|Beninese
Bhutan|27.5|89.6|Bhutanese
Bolivia|-16.5|-68.1|Bolivian
Bosnia|43.9|18.4|Bosnian
Botswana|-24.7|25.9|
Brazil|-15.8|-47.9|Brazilian,Brazilians,Lula,Bolsonaro
Bulgaria|42.7|23.3|Bulgarian
Burkina Faso|12.4|-1.5|Burkinabe
Burundi|-3.4|29.4|Burundian
Cambodia|11.6|104.9|Cambodian
Cameroon|3.9|11.5|Cameroonian
Canada|45.4|-75.7|Canadian,Canadians,Carney
Central African Republic|4.4|18.6|
Chad|12.1|15.0|Chadian
Chile|-33.4|-70.7|Chilean
China|39.9|116.4|Chinese,Xi Jinping
Colombia|4.7|-74.1|Colombian
DR Congo|-4.3|15.3|Democratic Republic of Congo,Democratic Republic of the Congo,DRC,Congolese,M23,Congo
Costa Rica|9.9|-84.1|
Croatia|45.8|16.0|Croatian
Cuba|23.1|-82.4|Cuban,Cubans
Cyprus|35.2|33.4|Cypriot
Czech Republic|50.1|14.4|Czech,Czechia
Denmark|55.7|12.6|Danish,Danes
Djibouti|11.6|43.1|
Dominican Republic|18.5|-69.9|Dominican
Ecuador|-0.2|-78.5|Ecuadorean,Ecuadorian
Egypt|30.0|31.2|Egyptian,Sisi
El Salvador|13.7|-89.2|Salvadoran,Bukele
Eritrea|15.3|38.9|Eritrean
Estonia|59.4|24.8|Estonian
Eswatini|-26.3|31.1|
Ethiopia|9.0|38.7|Ethiopian,Tigray
Fiji|-18.1|178.4|Fijian
Finland|60.2|24.9|Finnish,Finns
France|48.9|2.4|French,Macron,Le Pen
Gabon|0.4|9.5|Gabonese
Gambia|13.5|-16.6|Gambian
Gaza|31.5|34.45|Gazan,Gazans,Hamas
Georgia|41.7|44.8|Georgian Dream,Tbilisi
Germany|52.5|13.4|German,Germans,Merz,Bundestag,AfD
Ghana|5.6|-0.2|Ghanaian
Greece|38.0|23.7|Greek,Greeks
Greenland|64.2|-51.7|Greenlandic,Greenlanders
Guatemala|14.6|-90.5|Guatemalan
Guinea|9.6|-13.6|Guinean
Guinea-Bissau|11.9|-15.6|
Guyana|6.8|-58.2|Guyanese
Haiti|18.6|-72.3|Haitian,Haitians
Honduras|14.1|-87.2|Honduran
Hong Kong|22.3|114.2|
Hungary|47.5|19.0|Hungarian,Orbán,Orban
Iceland|64.1|-21.9|Icelandic
India|28.6|77.2|Indian,Indians,Modi
Indonesia|-6.2|106.8|Indonesian
Iran|35.7|51.4|Iranian,Iranians,Khamenei
Iraq|33.3|44.4|Iraqi,Iraqis
Ireland|53.3|-6.3|Irish
Israel|31.8|35.2|Israeli,Israelis,Netanyahu,IDF,Knesset
Italy|41.9|12.5|Italian,Italians,Meloni
Ivory Coast|5.4|-4.0|Ivorian
Jamaica|18.0|-76.8|Jamaican
Japan|35.7|139.7|Japanese
Jordan|31.9|35.9|Jordanian
Kazakhstan|51.2|71.4|Kazakh
Kenya|-1.3|36.8|Kenyan,Kenyans
Kosovo|42.7|21.2|
Kuwait|29.4|48.0|Kuwaiti
Kyrgyzstan|42.9|74.6|Kyrgyz
Laos|18.0|102.6|Laotian
Latvia|56.9|24.1|Latvian
Lebanon|33.9|35.5|Lebanese,Hezbollah
Lesotho|-29.3|27.5|
Liberia|6.3|-10.8|Liberian
Libya|32.9|13.2|Libyan
Lithuania|54.7|25.3|Lithuanian
Luxembourg|49.6|6.1|
Madagascar|-18.9|47.5|Malagasy
Malawi|-14.0|33.8|Malawian
Malaysia|3.1|101.7|Malaysian
Maldives|4.2|73.5|Maldivian
Mali|12.6|-8.0|Malian
Malta|35.9|14.5|Maltese
Mauritania|18.1|-16.0|
Mauritius|-20.2|57.5|
Mexico|19.4|-99.1|Mexican,Mexicans,Sheinbaum
Moldova|47.0|28.9|Moldovan
Mongolia|47.9|106.9|Mongolian
Montenegro|42.4|19.3|Montenegrin
Morocco|34.0|-6.8|Moroccan
Mozambique|-25.9|32.6|Mozambican
Myanmar|19.8|96.1|Burmese,Rohingya
Namibia|-22.6|17.1|Namibian
Nepal|27.7|85.3|Nepali,Nepalese
Netherlands|52.4|4.9|Dutch
New Caledonia|-22.3|166.5|Kanak
New Zealand|-41.3|174.8|New Zealander,Kiwi
Nicaragua|12.1|-86.3|Nicaraguan
Niger|13.5|2.1|Nigerien
Nigeria|9.1|7.4|Nigerian,Nigerians,Boko Haram,Tinubu
North Korea|39.0|125.8|North Korean,Kim Jong Un,Kim Jong-un
North Macedonia|42.0|21.4|
Norway|59.9|10.8|Norwegian
Oman|23.6|58.5|Omani
Pakistan|33.7|73.0|Pakistani,Pakistanis,Balochistan
Panama|9.0|-79.5|Panamanian,Panama Canal
Papua New Guinea|-9.5|147.2|
Paraguay|-25.3|-57.6|Paraguayan
Peru|-12.0|-77.0|Peruvian
Philippines|14.6|121.0|Filipino,Philippine,Marcos,Duterte
Poland|52.2|21.0|Polish,Poles,Tusk
Portugal|38.7|-9.1|Portuguese
Puerto Rico|18.5|-66.1|Puerto Rican
Qatar|25.3|51.5|Qatari
Romania|44.4|26.1|Romanian
Russia|55.8|37.6|Russian,Russians,Putin,Kremlin
Rwanda|-1.9|30.1|Rwandan
Samoa|-13.8|-171.8|Samoan
Saudi Arabia|24.7|46.7|Saudi,Saudis
Senegal|14.7|-17.5|Senegalese
Serbia|44.8|20.5|Serbian,Serbs,Vucic,Vučić
Sierra Leone|8.5|-13.2|
Singapore|1.3|103.8|Singaporean
Slovakia|48.1|17.1|Slovak,Fico
Slovenia|46.1|14.5|Slovenian
Solomon Islands|-9.4|160.0|
Somalia|2.0|45.3|Somali,al-Shabab,al-Shabaab
Somaliland|9.6|44.1|
South Africa|-25.7|28.2|South African,South Africans,Ramaphosa
South Korea|37.6|127.0|South Korean,South Koreans
South Sudan|4.9|31.6|South Sudanese
Spain|40.4|-3.7|Spanish,Spaniards,Catalan
Sri Lanka|6.9|79.9|Sri Lankan
Sudan|15.5|32.5|Sudanese,RSF,Darfur
Suriname|5.9|-55.2|Surinamese
Sweden|59.3|18.1|Swedish,Swedes
Switzerland|46.9|7.4|Swiss
Syria|33.5|36.3|Syrian,Syrians
Taiwan|25.0|121.5|Taiwanese
Tajikistan|38.6|68.8|Tajik
Tanzania|-6.8|39.3|Tanzanian
Thailand|13.8|100.5|Thai
Timor-Leste|-8.6|125.6|East Timor
Togo|6.1|1.2|Togolese
Tonga|-21.1|-175.2|Tongan
Trinidad and Tobago|10.7|-61.5|Trinidad
Tunisia|36.8|10.2|Tunisian
Turkey|39.9|32.9|Turkish,Türkiye,Erdogan,Erdoğan
Turkmenistan|37.9|58.4|Turkmen
Uganda|0.3|32.6|Ugandan
Ukraine|50.4|30.5|Ukrainian,Ukrainians,Zelensky,Zelenskyy
United Arab Emirates|24.5|54.4|UAE,Emirati
United Kingdom|51.5|-0.1|UK,Britain,British,Britons,England,English,Starmer,NHS,Downing Street
United States|38.9|-77.0|US,U.S.,USA,America,American,Americans,Trump,White House,Pentagon,Congress,Senate,Supreme Court,FBI,ICE,Vance,Republicans,Democrats
Uruguay|-34.9|-56.2|Uruguayan
Uzbekistan|41.3|69.3|Uzbek
Vanuatu|-17.7|168.3|
Vatican|41.9|12.45|Pope,Pope Leo,Holy See
Venezuela|10.5|-66.9|Venezuelan,Venezuelans,Maduro
Vietnam|21.0|105.9|Vietnamese
West Bank|31.9|35.2|Palestinian Authority,Palestinian,Palestinians,Palestine
Western Sahara|27.2|-13.2|Sahrawi
Yemen|15.4|44.2|Yemeni,Houthi,Houthis
Zambia|-15.4|28.3|Zambian
Zimbabwe|-17.8|31.0|Zimbabwean
Scotland|55.95|-3.2|Scottish,Scots
Wales|51.5|-3.2|Welsh
Northern Ireland|54.6|-5.9|
Antarctica|-77.8|166.7|Antarctic
Kashmir|34.1|74.8|Kashmiri
Crimea|45.0|34.1|Crimean
Tibet|29.7|91.1|Tibetan
"""

#: name | latitude | longitude | country | other names
CITIES = """
Aleppo|36.2|37.2|Syria|
Amsterdam|52.4|4.9|Netherlands|
Ankara|39.9|32.9|Turkey|
Athens|38.0|23.7|Greece|
Atlanta|33.7|-84.4|United States|
Auckland|-36.8|174.8|New Zealand|
Baghdad|33.3|44.4|Iraq|
Bali|-8.4|115.2|Indonesia|
Baltimore|39.3|-76.6|United States|
Bangkok|13.8|100.5|Thailand|
Barcelona|41.4|2.2|Spain|
Beijing|39.9|116.4|China|
Beirut|33.9|35.5|Lebanon|
Belfast|54.6|-5.9|Northern Ireland|
Belgorod|50.6|36.6|Russia|
Belgrade|44.8|20.5|Serbia|
Berlin|52.5|13.4|Germany|
Birmingham|52.5|-1.9|United Kingdom|
Bogotá|4.7|-74.1|Colombia|Bogota
Bondi|-33.9|151.3|Australia|Bondi Beach
Boston|42.4|-71.1|United States|
Brisbane|-27.5|153.0|Australia|Queensland
Brussels|50.8|4.4|Belgium|European Union,EU,European Commission,NATO
Bucharest|44.4|26.1|Romania|
Budapest|47.5|19.0|Hungary|
Buenos Aires|-34.6|-58.4|Argentina|
Cairo|30.0|31.2|Egypt|
Calgary|51.0|-114.1|Canada|Alberta
California|36.8|-119.8|United States|Californian
Cape Town|-33.9|18.4|South Africa|
Caracas|10.5|-66.9|Venezuela|
Chicago|41.9|-87.6|United States|Illinois
Colombo|6.9|79.9|Sri Lanka|
Colorado|39.7|-105.0|United States|Denver
Copenhagen|55.7|12.6|Denmark|
Dallas|32.8|-96.8|United States|
Damascus|33.5|36.3|Syria|
Delhi|28.6|77.2|India|New Delhi
Detroit|42.3|-83.0|United States|Michigan
Dhaka|23.8|90.4|Bangladesh|
Dnipro|48.5|35.0|Ukraine|
Doha|25.3|51.5|Qatar|
Donetsk|48.0|37.8|Ukraine|Donbas,Pokrovsk
Dubai|25.2|55.3|United Arab Emirates|
Dublin|53.3|-6.3|Ireland|
Edinburgh|55.95|-3.2|Scotland|
El Fasher|13.6|25.4|Sudan|el-Fasher
Florida|28.1|-81.6|United States|
Geneva|46.2|6.1|Switzerland|World Health Organization,WHO
Glasgow|55.9|-4.3|Scotland|
Goma|-1.7|29.2|DR Congo|
Hanoi|21.0|105.9|Vietnam|
Havana|23.1|-82.4|Cuba|
Hawaii|21.3|-157.9|United States|Honolulu
Houston|29.8|-95.4|United States|
Islamabad|33.7|73.0|Pakistan|
Istanbul|41.0|29.0|Turkey|
Jakarta|-6.2|106.8|Indonesia|
Jerusalem|31.8|35.2|Israel|
Johannesburg|-26.2|28.0|South Africa|
Kabul|34.5|69.2|Afghanistan|
Karachi|24.9|67.0|Pakistan|
Kathmandu|27.7|85.3|Nepal|
Kharkiv|50.0|36.2|Ukraine|
Khartoum|15.5|32.5|Sudan|
Kherson|46.6|32.6|Ukraine|
Kinshasa|-4.3|15.3|DR Congo|
Kursk|51.7|36.2|Russia|
Kyiv|50.4|30.5|Ukraine|Kiev
Lagos|6.5|3.4|Nigeria|
Lahore|31.5|74.3|Pakistan|
Las Vegas|36.2|-115.1|United States|Nevada
Lima|-12.0|-77.0|Peru|
Lisbon|38.7|-9.1|Portugal|
Liverpool|53.4|-3.0|United Kingdom|
London|51.5|-0.1|United Kingdom|
Los Angeles|34.1|-118.2|United States|Hollywood
Louvre|48.86|2.34|France|
Lviv|49.8|24.0|Ukraine|
Madrid|40.4|-3.7|Spain|
Manchester|53.5|-2.2|United Kingdom|
Manila|14.6|121.0|Philippines|
Mariupol|47.1|37.5|Ukraine|
Melbourne|-37.8|145.0|Australia|
Miami|25.8|-80.2|United States|Mar-a-Lago
Milan|45.5|9.2|Italy|
Minneapolis|45.0|-93.3|United States|Minnesota
Minsk|53.9|27.6|Belarus|
Mogadishu|2.0|45.3|Somalia|
Montreal|45.5|-73.6|Canada|Quebec
Moscow|55.8|37.6|Russia|
Mumbai|19.1|72.9|India|Bollywood
Munich|48.1|11.6|Germany|Bavaria
Nairobi|-1.3|36.8|Kenya|
New England|43.6|-71.5|United States|New Hampshire,Vermont,Maine
New Jersey|40.2|-74.7|United States|
New Mexico|34.5|-106.1|United States|
New Orleans|30.0|-90.1|United States|Louisiana
New York|40.7|-74.0|United States|Wall Street,Manhattan,Brooklyn,Broadway,United Nations,UN
North Carolina|35.8|-78.6|United States|
Odesa|46.5|30.7|Ukraine|Odessa
Ohio|40.0|-83.0|United States|
Oslo|59.9|10.8|Norway|
Paris|48.9|2.4|France|
Pennsylvania|40.3|-76.9|United States|Philadelphia
Port-au-Prince|18.6|-72.3|Haiti|
Portland|45.5|-122.7|United States|Oregon
Prague|50.1|14.4|Czech Republic|
Pretoria|-25.7|28.2|South Africa|
Pyongyang|39.0|125.8|North Korea|
Rafah|31.3|34.25|Gaza|Khan Younis
Red Sea|20.0|38.5|Yemen|
Rio de Janeiro|-22.9|-43.2|Brazil|Rio
Riyadh|24.7|46.7|Saudi Arabia|
Rome|41.9|12.5|Italy|
San Francisco|37.8|-122.4|United States|Silicon Valley
Sanaa|15.4|44.2|Yemen|
Santiago|-33.4|-70.7|Chile|
São Paulo|-23.6|-46.6|Brazil|Sao Paulo
Seattle|47.6|-122.3|United States|Washington state
Seoul|37.6|127.0|South Korea|
Shanghai|31.2|121.5|China|
Shenzhen|22.5|114.1|China|
South China Sea|13.0|114.5|China|
Srebrenica|44.1|19.3|Bosnia|
St Petersburg|59.9|30.3|Russia|St. Petersburg
Stockholm|59.3|18.1|Sweden|Nobel
Strait of Hormuz|26.6|56.3|Iran|Hormuz
Sydney|-33.9|151.2|Australia|New South Wales
Taipei|25.0|121.5|Taiwan|
Tehran|35.7|51.4|Iran|
Tel Aviv|32.1|34.8|Israel|
Texas|31.0|-98.5|United States|Austin
The Hague|52.1|4.3|Netherlands|International Criminal Court,ICC
Tokyo|35.7|139.7|Japan|
Toronto|43.7|-79.4|Canada|Ontario
Tripoli|32.9|13.2|Libya|
Vancouver|49.3|-123.1|Canada|British Columbia
Venice|45.4|12.3|Italy|
Vienna|48.2|16.4|Austria|
Warsaw|52.2|21.0|Poland|
Washington|38.9|-77.0|United States|
Wuhan|30.6|114.3|China|
Zaporizhzhia|47.8|35.2|Ukraine|
Zurich|47.4|8.5|Switzerland|
"""


#: The part of the world each country is in, as news desks divide it.
REGIONS = {
    "Africa": "Algeria,Angola,Benin,Botswana,Burkina Faso,Burundi,Cameroon,Central African Republic,Chad,DR Congo,Djibouti,Egypt,Eritrea,Eswatini,Ethiopia,Gabon,Gambia,Ghana,Guinea,"
              "Guinea-Bissau,Ivory Coast,Kenya,Lesotho,Liberia,Libya,Madagascar,Malawi,Mali,Mauritania,Mauritius,Morocco,Mozambique,Namibia,Niger,Nigeria,Rwanda,Senegal,Sierra Leone,"
              "Somalia,Somaliland,South Africa,South Sudan,Sudan,Tanzania,Togo,Tunisia,Uganda,Western Sahara,Zambia,Zimbabwe",
    "Antarctica": "Antarctica",
    "Central America and Caribbean": "Bahamas,Belize,Costa Rica,Cuba,Dominican Republic,El Salvador,Guatemala,Haiti,Honduras,Jamaica,Nicaragua,Panama,Puerto Rico,Trinidad and Tobago",
    "Central Asia": "Kazakhstan,Kyrgyzstan,Tajikistan,Turkmenistan,Uzbekistan",
    "East Asia": "China,Hong Kong,Japan,Mongolia,North Korea,South Korea,Taiwan,Tibet",
    "Europe": "Albania,Armenia,Austria,Azerbaijan,Belarus,Belgium,Bosnia,Bulgaria,Crimea,Croatia,Cyprus,Czech Republic,Denmark,Estonia,Finland,France,Georgia,Germany,Greece,Hungary,Iceland,"
              "Ireland,Italy,Kosovo,Latvia,Lithuania,Luxembourg,Malta,Moldova,Montenegro,Netherlands,North Macedonia,Northern Ireland,Norway,Poland,Portugal,Romania,Russia,Scotland,Serbia,"
              "Slovakia,Slovenia,Spain,Sweden,Switzerland,Ukraine,United Kingdom,Vatican,Wales",
    "Middle East": "Bahrain,Gaza,Iran,Iraq,Israel,Jordan,Kuwait,Lebanon,Oman,Qatar,Saudi Arabia,Syria,Turkey,United Arab Emirates,West Bank,Yemen",
    "North America": "Canada,Greenland,Mexico,United States",
    "Oceania": "Australia,Fiji,New Caledonia,New Zealand,Papua New Guinea,Samoa,Solomon Islands,Tonga,Vanuatu",
    "South America": "Argentina,Bolivia,Brazil,Chile,Colombia,Ecuador,Guyana,Paraguay,Peru,Suriname,Uruguay,Venezuela",
    "South Asia": "Afghanistan,Bangladesh,Bhutan,India,Kashmir,Maldives,Nepal,Pakistan,Sri Lanka",
    "Southeast Asia": "Cambodia,Indonesia,Laos,Malaysia,Myanmar,Philippines,Singapore,Thailand,Timor-Leste,Vietnam",
}
_REGION = {c: r for r, some in REGIONS.items() for c in some.split(",")}


def region(place: dict) -> str:
    """The part of the world a place is in: its country's, or (a quake at sea, a state) that of the nearest place known."""
    if place["country"] in _REGION:
        return _REGION[place["country"]]
    lat, lon = radians(place["lat"]), radians(place["lon"])

    def near(p: dict) -> float:
        a, b = radians(p["lat"]), radians(p["lon"])
        return sin(lat) * sin(a) + cos(lat) * cos(a) * cos(lon - b)
    return _REGION[max(PLACES.values(), key=near)["country"]]


def _table() -> tuple[dict, dict]:
    """Every name that says a place: to the place, and to how plainly it says it (its own name, or a word for its people)."""
    places, words = {}, {}
    for line in COUNTRIES.strip().splitlines():
        name, lat, lon, others = line.split("|")
        places[name] = {"name": name, "lat": float(lat), "lon": float(lon), "country": name, "city": False}
        words[name] = (name, 3)
        for o in filter(None, others.split(",")):
            words[o] = (name, 2)
    for line in CITIES.strip().splitlines():
        name, lat, lon, country, others = line.split("|")
        places[name] = {"name": name, "lat": float(lat), "lon": float(lon), "country": country, "city": True}
        words[name] = (name, 4)
        for o in filter(None, others.split(",")):
            # A body that sits in a city is spoken of everywhere: said only when nothing else is.
            words[o] = (name, 1 if o in ("European Union", "EU", "European Commission", "NATO", "United Nations", "UN", "WHO", "World Health Organization",
                                         "ICC", "International Criminal Court", "Nobel", "Wall Street") else 3)
    # Who speaks for a country far from what is spoken of: weaker than its name.
    for w in ("Trump", "Putin", "Vance", "ICE", "Congress", "Senate", "Marcos", "Pope", "Kiwi", "Polish", "English", "Dutch", "Tusk"):
        words[w] = (words[w][0], 1)
    return places, words


PLACES, WORDS = _table()
_NAMED = re.compile(r"(?<!\w)(" + "|".join(re.escape(w) for w in sorted(WORDS, key=len, reverse=True)) + r")(?:'s|’s|s'|)(?![\w])")
_AT = re.compile(r"\b(in|near|at|on|off|across|outside|over|hits?|strikes?|rocks?|from|to|into|against)\s+(the |southern |northern |eastern |western |central |east |west |north |south )*$", re.I)


def named(text: str) -> list[tuple[str, int, bool]]:
    """Each place the words name, in order: which, how plainly, and whether something is said to be there."""
    out, end = [], -1
    for m in _NAMED.finditer(text):
        # After a hyphen, only if what is before it is a place too: "U.S.-Cuba tensions", but not "anti-Trump".
        if text[m.start() - 1:m.start()] == "-" and end != m.start() - 1:
            continue
        end = m.end()
        out.append((*WORDS[m.group(1)], bool(_AT.search(text[max(0, m.start() - 32):m.start()]))))
    return out


def where(title: str, summary: str = "", tagged: tuple = ()) -> dict | None:
    """The place a story is, or None if its words name none. The title counts for more than what is under it."""
    score: dict[str, float] = {}
    for weight, text in ((3, title), (1, summary)):
        seen = set()
        for name, plain, there in named(text):
            if name in seen and not there:
                continue
            seen.add(name)
            score[name] = score.get(name, 0) + weight * (plain + (2.5 if there else 0))
    for name in tagged:
        if name in WORDS:
            score[WORDS[name][0]] = score.get(WORDS[name][0], 0) + 3
    if not score:
        return None
    # A city speaks for its country too, and is the better place to look.
    for name in score:
        p = PLACES[name]
        if p["city"] and p["country"] in score:
            score[name] += score[p["country"]] * .6
    return PLACES[max(score, key=lambda n: score[n])]
