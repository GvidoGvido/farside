// Hand-checked facts for the panels. Numbers are rounded, from NASA fact sheets / ESA / IAU summaries.

export const PLANET: Record<string, { stats: [string, string][]; facts: string[] }> = {
  Sun: { stats: [['Age', '4.6 billion yr'], ['Surface', '5,500 °C'], ['Core', '15 million °C'], ['Gravity', '28× Earth']],
    facts: ['Holds 99.86% of all the mass in the solar system.', 'Every second it turns 4 million tonnes of matter into light.', 'Its light takes about 8 minutes 20 seconds to reach you.'] },
  Moon: { stats: [['Orbit', '27.3 days'], ['Phases repeat', '29.5 days'], ['Surface', '−173 to 127 °C'], ['Gravity', '0.17× Earth']],
    facts: ['It always shows us the same face: it spins exactly once per orbit.', 'It drifts 3.8 cm farther from Earth every year.', '12 people walked on it between 1969 and 1972.'] },
  Mercury: { stats: [['Day (sunrise→sunrise)', '176 Earth days'], ['Year', '88 days'], ['Moons', '0'], ['Surface', '−173 to 427 °C']],
    facts: ['One day lasts two of its years.', 'No air to hold heat: the night side freezes while the day side melts lead.', 'Ice survives in craters at its poles that never see sunlight.'] },
  Venus: { stats: [['Day', '117 Earth days'], ['Year', '225 days'], ['Moons', '0'], ['Surface', '465 °C']],
    facts: ['It spins backwards: the Sun rises in the west there.', 'Surface pressure is 92× Earth’s — like 900 m under the sea.', 'Its clouds are sulphuric acid; they reflect so much light it is the brightest planet.'] },
  Mars: { stats: [['Day', '24 h 40 min'], ['Year', '687 days'], ['Moons', '2 · Phobos, Deimos'], ['Average', '−63 °C']],
    facts: ['Olympus Mons is nearly three times the height of Everest.', 'Its red is rust: iron oxide dust covers the planet.', 'Sunsets there are blue.'] },
  Jupiter: { stats: [['Day', '9 h 56 min'], ['Year', '11.9 years'], ['Moons', '95'], ['Gravity', '2.5× Earth']],
    facts: ['The Great Red Spot is a storm wider than Earth, raging for centuries.', 'You could fit 1,300 Earths inside it.', 'Its moon Europa hides a salty ocean under the ice.'] },
  Saturn: { stats: [['Day', '10 h 33 min'], ['Year', '29.4 years'], ['Moons', '274'], ['Density', 'less than water']],
    facts: ['It would float in a bathtub big enough.', 'The rings are 280,000 km wide but mostly less than 1 km thick.', 'Its moon Titan has rain, rivers and seas — of methane.'] },
  Uranus: { stats: [['Day', '17 h 14 min'], ['Year', '84 years'], ['Moons', '28'], ['Cloud tops', '−195 °C']],
    facts: ['Tipped 98°: each pole gets 42 years of sunlight, then 42 of darkness.', 'The first planet found with a telescope (Herschel, 1781).', 'Only one spacecraft has ever visited: Voyager 2, in 1986.'] },
  Neptune: { stats: [['Day', '16 h 6 min'], ['Year', '165 years'], ['Moons', '16'], ['Winds', '2,100 km/h']],
    facts: ['The windiest planet: its gusts reach 2,100 km/h, faster than sound on Earth.', 'It has completed only one orbit since it was discovered.', 'Its moon Triton orbits backwards and has nitrogen geysers.'] },
  Pluto: { stats: [['Day', '6.4 Earth days'], ['Year', '248 years'], ['Moons', '5'], ['Surface', '−229 °C']],
    facts: ['A heart-shaped glacier of nitrogen ice, Tombaugh Regio, covers its face.', 'Reclassified as a dwarf planet in 2006.', 'New Horizons photographed it up close in July 2015.'] },
};

export const PROBE: Record<string, string[]> = {
  'Voyager 1': ['Crossed into interstellar space in August 2012.', 'Carries the Golden Record: sounds and images of Earth.', 'Its radio transmitter runs on about 20 watts — a fridge light bulb.'],
  'Voyager 2': ['The only spacecraft to have visited Uranus and Neptune.', 'Entered interstellar space in November 2018.'],
  'New Horizons': ['Crossed 5 billion km in 9.5 years to reach Pluto.', 'Then flew past Arrokoth, the most distant world ever explored.'],
  'James Webb Space Telescope': ['Its 6.5 m gold mirror is folded like origami to fit in the rocket.', 'Sees infrared light from galaxies formed 13.5 billion years ago.', 'Its sunshield is the size of a tennis court.'],
  'Parker Solar Probe': ['Flies through the Sun’s outer atmosphere at up to 690,000 km/h.', 'Its heat shield faces nearly 1,400 °C while the instruments stay at room temperature.'],
};

export const DSO: Record<string, string[]> = {
  M31: ['On a collision course with the Milky Way — they merge in about 4.5 billion years.', 'It spans six full Moons on the sky; your eye only sees its bright core.'],
  M42: ['About 24 light-years across, lit by four hot young stars called the Trapezium.', 'Hundreds of stars with planet-forming discs have been found inside.'],
  M45: ['Called the Seven Sisters; most people see six stars with the naked eye.', 'The blue haze is dust the cluster is drifting through, not its birth cloud.'],
  M44: ['Galileo was the first to see it as stars, in 1609.', 'Planets have been found around stars inside it.'],
  M13: ['Some 300,000 stars packed into a ball 145 light-years wide.', 'In 1974 the Arecibo message was beamed toward it.'],
  M8: ['Contains a "Hourglass" of gas carved by the light of a massive young star.', 'Stars are forming inside it right now.'],
  M57: ['The ring is the outer layers of a dying star, blown off a few thousand years ago.', 'Our Sun will make a nebula like this in about 5 billion years.'],
  M1: ['Chinese astronomers saw this star explode in 1054 — bright enough to see in daylight.', 'At its centre spins a pulsar, 30 times per second.'],
  M51: ['The first galaxy in which spiral arms were noticed (Lord Rosse, 1845).', 'A smaller galaxy is tugging on one of its arms.'],
  M81: ['Its gravity is stirring up its neighbour, the Cigar Galaxy, triggering a burst of star birth.'],
  NGC869: ['Two clusters about 300 light-years apart, each around 13 million years old.'],
  LMC: ['A small galaxy orbiting ours; only visible from the southern hemisphere.', 'Supernova 1987A exploded here, the closest seen since 1604.'],
  SMC: ['Ferdinand Magellan’s crew described both clouds on their voyage in 1519–22.'],
  SgrA: ['Stars whip around it at up to 8% of the speed of light. Timing their orbits is how it was weighed, earning the 2020 Nobel Prize.', 'In 2022 the Event Horizon Telescope, a planet-sized network of radio dishes, photographed its shadow.', 'Dust hides it completely from your eyes. You are looking straight at it, and see nothing.'],
  NGC3372: ['Home of Eta Carinae, a star 100× the Sun’s mass that could explode any time.', 'Four times larger than the Orion Nebula.'],
};

/** A few of the famous stars. Keyed by proper name (HYG `proper`). */
export const STAR: Record<string, string[]> = {
  Sirius: ['The brightest star in the night sky — and one of the closest.', 'It has a white dwarf companion, Sirius B, the size of Earth.'],
  Canopus: ['Second-brightest star; spacecraft use it to orient themselves.'],
  Arcturus: ['Its light was used to open the 1933 Chicago World’s Fair.', 'An old star from the galaxy’s halo, moving fast across our part of space.'],
  Vega: ['It was the North Star 12,000 years ago and will be again in 13,700 years.', 'Spins so fast it is flattened, with cooler poles than its equator.'],
  Capella: ['Actually four stars: two yellow giants and two red dwarfs.'],
  Rigel: ['About 100,000 times brighter than the Sun.', 'A young supergiant that will end in a supernova.'],
  Procyon: ['Its name means "before the dog": it rises just before Sirius.'],
  Betelgeuse: ['A red supergiant so large it would swallow the orbit of Jupiter.', 'It will explode as a supernova — sometime in the next 100,000 years.', 'In 2019–20 it dimmed dramatically after belching out a cloud of dust.'],
  Achernar: ['Spins so fast it is 35% wider at the equator than pole to pole.'],
  Altair: ['Rotates once every 9 hours — fast enough to squash it into an egg shape.'],
  Aldebaran: ['The red eye of Taurus; Pioneer 10 is heading its way, arriving in 2 million years.'],
  Antares: ['Its name means "rival of Mars" for its red colour.', 'About 700 times wider than the Sun.'],
  Spica: ['Two hot blue stars orbiting each other every four days.'],
  Pollux: ['The closest giant star to the Sun, with a giant planet of its own.'],
  Castor: ['Six stars in one: three pairs orbiting each other.'],
  Deneb: ['One of the most luminous stars known — perhaps 200,000× the Sun.', 'If it were as close as Sirius it would be as bright as a half Moon.'],
  Regulus: ['Spins so fast it is nearly tearing itself apart.'],
  Fomalhaut: ['Surrounded by a huge ring of icy debris, like our Kuiper Belt.'],
  Polaris: ['It sits within 1° of the north celestial pole, so it barely moves all night.', 'A pulsating supergiant with two companions.'],
  'Rigil Kentaurus': ['Part of Alpha Centauri, the nearest star system: 4.4 light-years.', 'Its small companion Proxima has a planet in the habitable zone.'],
  Hadar: ['A triple system of hot blue giants.'],
  Mira: ['Pulses from naked-eye bright to invisible every 11 months.', 'Trails a tail of shed gas 13 light-years long.'],
  Algol: ['The "Demon Star": a companion eclipses it every 2.87 days and it visibly fades.'],
  Mizar: ['With Alcor, the classic test of eyesight; it was the first double star seen in a telescope.'],
  Bellatrix: ['A hot blue giant, Orion’s left shoulder.'],
  Alnilam: ['The middle star of Orion’s Belt — a supergiant 2,000 light-years away.'],
  Dubhe: ['Follow the two stars at the end of the Big Dipper’s bowl to find Polaris.'],
  Shaula: ['The stinger of Scorpius.'],
  Alphard: ['Its name means "the solitary one": the only bright star in its patch of sky.'],
  Thuban: ['It was the pole star when the Egyptian pyramids were built.'],
};

/** Life story from luminosity class / size. */
export function starLife(sp: string, Rsun: number, L: number) {
  const cls = sp.match(/(Ia|Ib|II|III|IV|V)/)?.[1] || (Rsun > 50 ? 'I' : Rsun > 5 ? 'III' : 'V');
  const stage = /^I/.test(cls) && cls !== 'IV' && cls !== 'III' && cls !== 'II' ? 'Supergiant, late life' : cls === 'III' || cls === 'II' ? 'Giant, swollen' : cls === 'IV' ? 'Subgiant' : 'Prime of life, like Sun';
  const massive = L > 5000 || /^I/.test(cls) && cls !== 'IV' && cls !== 'III' && cls !== 'II';
  const fate = massive ? 'Supernova' : 'White dwarf';
  return { stage, fate };
}

/** IAU abbreviation → [name, genitive], for speaking "Eta Orionis, in Orion". */
export const CONST: Record<string, [string, string]> = {
  And: ['Andromeda', 'Andromedae'], Ant: ['Antlia', 'Antliae'], Aps: ['Apus', 'Apodis'], Aqr: ['Aquarius', 'Aquarii'], Aql: ['Aquila', 'Aquilae'], Ara: ['Ara', 'Arae'], Ari: ['Aries', 'Arietis'], Aur: ['Auriga', 'Aurigae'],
  Boo: ['Boötes', 'Boötis'], Cae: ['Caelum', 'Caeli'], Cam: ['Camelopardalis', 'Camelopardalis'], Cnc: ['Cancer', 'Cancri'], CVn: ['Canes Venatici', 'Canum Venaticorum'], CMa: ['Canis Major', 'Canis Majoris'], CMi: ['Canis Minor', 'Canis Minoris'], Cap: ['Capricornus', 'Capricorni'],
  Car: ['Carina', 'Carinae'], Cas: ['Cassiopeia', 'Cassiopeiae'], Cen: ['Centaurus', 'Centauri'], Cep: ['Cepheus', 'Cephei'], Cet: ['Cetus', 'Ceti'], Cha: ['Chamaeleon', 'Chamaeleontis'], Cir: ['Circinus', 'Circini'], Col: ['Columba', 'Columbae'],
  Com: ['Coma Berenices', 'Comae Berenices'], CrA: ['Corona Australis', 'Coronae Australis'], CrB: ['Corona Borealis', 'Coronae Borealis'], Crv: ['Corvus', 'Corvi'], Crt: ['Crater', 'Crateris'], Cru: ['Crux', 'Crucis'], Cyg: ['Cygnus', 'Cygni'], Del: ['Delphinus', 'Delphini'],
  Dor: ['Dorado', 'Doradus'], Dra: ['Draco', 'Draconis'], Equ: ['Equuleus', 'Equulei'], Eri: ['Eridanus', 'Eridani'], For: ['Fornax', 'Fornacis'], Gem: ['Gemini', 'Geminorum'], Gru: ['Grus', 'Gruis'], Her: ['Hercules', 'Herculis'],
  Hor: ['Horologium', 'Horologii'], Hya: ['Hydra', 'Hydrae'], Hyi: ['Hydrus', 'Hydri'], Ind: ['Indus', 'Indi'], Lac: ['Lacerta', 'Lacertae'], Leo: ['Leo', 'Leonis'], LMi: ['Leo Minor', 'Leonis Minoris'], Lep: ['Lepus', 'Leporis'],
  Lib: ['Libra', 'Librae'], Lup: ['Lupus', 'Lupi'], Lyn: ['Lynx', 'Lyncis'], Lyr: ['Lyra', 'Lyrae'], Men: ['Mensa', 'Mensae'], Mic: ['Microscopium', 'Microscopii'], Mon: ['Monoceros', 'Monocerotis'], Mus: ['Musca', 'Muscae'],
  Nor: ['Norma', 'Normae'], Oct: ['Octans', 'Octantis'], Oph: ['Ophiuchus', 'Ophiuchi'], Ori: ['Orion', 'Orionis'], Pav: ['Pavo', 'Pavonis'], Peg: ['Pegasus', 'Pegasi'], Per: ['Perseus', 'Persei'], Phe: ['Phoenix', 'Phoenicis'],
  Pic: ['Pictor', 'Pictoris'], Psc: ['Pisces', 'Piscium'], PsA: ['Piscis Austrinus', 'Piscis Austrini'], Pup: ['Puppis', 'Puppis'], Pyx: ['Pyxis', 'Pyxidis'], Ret: ['Reticulum', 'Reticuli'], Sge: ['Sagitta', 'Sagittae'], Sgr: ['Sagittarius', 'Sagittarii'],
  Sco: ['Scorpius', 'Scorpii'], Scl: ['Sculptor', 'Sculptoris'], Sct: ['Scutum', 'Scuti'], Ser: ['Serpens', 'Serpentis'], Sex: ['Sextans', 'Sextantis'], Tau: ['Taurus', 'Tauri'], Tel: ['Telescopium', 'Telescopii'], Tri: ['Triangulum', 'Trianguli'],
  TrA: ['Triangulum Australe', 'Trianguli Australis'], Tuc: ['Tucana', 'Tucanae'], UMa: ['Ursa Major', 'Ursae Majoris'], UMi: ['Ursa Minor', 'Ursae Minoris'], Vel: ['Vela', 'Velorum'], Vir: ['Virgo', 'Virginis'], Vol: ['Volans', 'Volantis'], Vul: ['Vulpecula', 'Vulpeculae'],
};
