// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Words commonly used in English, roughly the commonest first: what the on-screen keyboard offers (predict.ts) before
 * it has seen much of your own writing. Written out here, not taken from anyone's list.
 */
export const COMMON: readonly string[] = `
the to and a of I in is that it you for on have with this be are not was but we my can they at as if so what do all
just your from will or about me an one like know there get when has he out don't time up would more some she how them
had who think their good see were go really also it's people because want very no been make work now only need I'm than
way could right then other much going back here well any even should did after our too look thing things him her take
over say first where most day us into which two these its still something let come give help great new long before
every through little same those sure last next week today tomorrow yesterday morning afternoon evening night tonight
Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April June July August September
October November December year month hour minute weekend thanks thank please yes okay sorry hello hi hey maybe
meeting call email send talk ask tell find put try use used using start started stop end keep made making left might
must being both each while again always never ever sometimes often usually already soon later early late almost enough
around another since until between during without within against under above below off down away together home house
school office room class student students teacher teachers parent parents family kids child children friend friends
mom dad brother sister wife husband son daughter baby man woman men women person everyone someone anyone nobody
everything anything nothing somewhere anywhere big small large short high low old young better best worse worst bad
nice happy sad hard easy easier ready done finished complete completed important different sure possible true false
real open close closed full empty free busy fun fine cool hot cold warm clear simple quick quickly slow fast able
can't won't didn't doesn't isn't wasn't aren't weren't haven't hasn't hadn't wouldn't couldn't shouldn't I'll I've I'd
you're you'll you've you'd we're we'll we've we'd they're they'll they've he's she's that's there's here's what's who's
let's how's where's
number name address phone message text note notes list task tasks project projects plan plans planning idea ideas
question questions answer answers problem problems issue issues change changes changed update updated check checked
review read reading write writing wrote written word words page pages book books story letter paper document file files
folder picture photo video music movie game show watch listen hear heard play played learn learning learned teach
teaching study test data report reports schedule scheduled calendar event events date dates deadline agenda meet met
join visit trip travel drive car train plane flight bus airport hotel ticket store shop buy bought sell pay paid cost
price money bank budget bill order ordered food eat lunch dinner breakfast coffee tea water milk bread eggs cheese
chicken fruit dog cat walk run running exercise sleep wake health doctor appointment medicine sick feel feeling felt
felt love loved hope hoping wish believe guess understand understood remember forget forgot mean means meant seem seems
happen happened happening become became bring brought build built buy carry catch choose chose consider continue create
created cut decide decided decision discuss discussed discussion draw drop expect explain fall fill finish fix fixed
follow following get getting gave given grow hang hold held include included including increase keep kept lead leave
leaving lose lost miss missed move moved moving offer pick point prepare present provide pull push reach receive
received remind reminder remove replace reply respond response return save saw seen set setting settings share shared
sit sign signed spend spent stand stay support suggest suggestion supposed take taken taking thought throw told took
touch turn turned wait waiting wear win wonder wondering worked working works worry write
able across actually add added additional ago agree ahead along alone although amazing among amount apart apparently
appreciate appropriate area aside available average aware basic basically beautiful behind beginning besides beyond
bit board body bottom box break bright broken building business careful case center certain certainly chance city
classroom clean code color comfortable comment comments common community company completely computer concern concerned
concerns confirm confirmed congratulations connect connected connection contact control conversation copy correct
country county couple course cover critical current currently customer daily deal deep definitely department design
desk detail details develop development device difference difficult direct direction directly director district
double draft due earlier either email emails else emergency energy entire environment equipment especially
evaluation eventually exactly example excellent except excited exciting experience extra face fact fair far
favorite feature features feedback few field figure final finally first five focus folks form former forward four
funny future garden general gift girl boy glad goal goals government grade grades graduate grant ground group groups
guide guy guys half hand hands handle happier head heart heavy helpful helped helping hire history hit holiday
hospital huge human idea immediately impact improve improvement individual information initial inside instead
instruction interest interested interesting interview introduce invite invited involved item items itself job join
key kind kitchen knew language laptop law leader leaders leadership least legal less lesson level library life light
line link list live local location longer looking looks lot lots lucky machine main major manage management manager map
mark market master matter matters maximum meal media medical member members memory mention mentioned middle mind mine
minutes moment months mostly mother move myself national natural near nearly necessary needed needs neither network
news nice nine none normal normally north south east west notice nurse obviously offer online onto opinion opportunity
option options original others ourselves outside overall own owner pack package park part particular particularly
partner party pass past path patient pen perfect perhaps period permission personal phone piece place places plant
player policy position positive possibly potential power practice prefer presentation president pretty previous
principal print private probably process product professional program progress promise proper proposal protect proud
public purpose quality quarter quiet quite radio rain random rather reason reasonable reasons recent recently
recommend record red blue green yellow black white brown orange purple pink gray regarding regular related
relationship release remaining remote request require required requirement research resource resources responsible rest
restaurant result results rich ride road role rule rules safe safety sample schools science screen season seat second
section security select senior sense separate series serious service session several shape sheet short side similar
simply single site situation six size skills snow social software solution somebody soft song sort sound source space
speak special specific specifically staff stage standard state statement station step steps stick straight strategy
street strong structure stuff style subject success successful such suddenly summer sun superintendent surprise
switch system table team technology ten term terrible thanksgiving Christmas themselves therefore thinking third
though three throughout tired title tool tools top topic total totally toward town track traffic training transfer
tree trouble truck trying twelve twenty twice type typical unable unfortunately union unit unless upcoming upon useful
user users valuable value various version view village voice vote wall wanted wanting warning weather website weeks
weight welcome whatever wheel whenever whether whole whose wide willing window winter spring fall wonderful world
worried worth yard yeah years yet yourself zero eight seven eleven hundred thousand million
`.trim().split(/\s+/).filter((w, i, all) => all.indexOf(w) === i);
