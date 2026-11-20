// Hand-checked reference facts for explanations (from Parallax). Rounded numbers from NASA fact sheets / ESA / IAU summaries.
// TODO before the demo: re-check moon counts against NASA (they change as new moons are confirmed).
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

