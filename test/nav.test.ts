import { describe, expect, it } from "vitest";
import { bearingOf, buildGraph, classifyTurn, findRoute, legCost, passedPlaces, pointAlong, projectOnLine, routeFacts, routeTemplate, tobler, turnPhrase, walkable, type Way } from "../src/nav/route";
import { clipLine } from "../src/nav/tiles";

/** A 5 × 5 grid of streets 100 m apart (x east, z south), each street a separate line, as tiles deliver them. */
function grid(n = 5, step = 100, cls = "minor"): Way[] {
  const ways: Way[] = [];
  for (let i = 0; i < n; i++) {
    ways.push({ cls, pts: Array.from({ length: n }, (_, j) => ({ x: i * step, z: j * step })) }); // north–south
    ways.push({ cls, pts: Array.from({ length: n }, (_, j) => ({ x: j * step, z: i * step })) }); // east–west
  }
  return ways;
}

describe("nav: turns", () => {
  it("classifies a change of heading", () => {
    expect(classifyTurn(0)).toBe("straight");
    expect(classifyTurn(-15)).toBe("straight");
    expect(classifyTurn(35)).toBe("slight right");
    expect(classifyTurn(-40)).toBe("slight left");
    expect(classifyTurn(90)).toBe("right");
    expect(classifyTurn(-90)).toBe("left");
    expect(classifyTurn(140)).toBe("sharp right");
    expect(classifyTurn(-150)).toBe("sharp left");
    expect(classifyTurn(178)).toBe("u-turn");
    expect(classifyTurn(270)).toBe("left"); // wraps
  });
  it("words a turn", () => {
    expect(turnPhrase({ dir: "left", onto: "Stradun" })).toBe("Turn left onto Stradun");
    expect(turnPhrase({ dir: "slight right" })).toBe("Bear right");
    expect(turnPhrase({ dir: "sharp left" })).toBe("Sharp left");
  });
  it("measures bearings in the horizon frame (x east, z south)", () => {
    expect(bearingOf({ x: 0, z: 0 }, { x: 0, z: -10 })).toBeCloseTo(0);
    expect(bearingOf({ x: 0, z: 0 }, { x: 10, z: 0 })).toBeCloseTo(90);
    expect(bearingOf({ x: 0, z: 0 }, { x: 0, z: 10 })).toBeCloseTo(180);
    expect(bearingOf({ x: 0, z: 0 }, { x: -10, z: 0 })).toBeCloseTo(270);
  });
});

describe("nav: walking time", () => {
  it("follows Tobler's hiking function", () => {
    expect(tobler(0)).toBeCloseTo(5.04, 2);
    expect(tobler(-0.05)).toBeCloseTo(6, 5); // fastest on a gentle descent
    expect(tobler(0.2)).toBeLessThan(tobler(-0.2)); // climbing is slower than going down the same slope
    expect(tobler(0.6)).toBeLessThan(1);
  });
  it("adds climb and time from the terrain", () => {
    const flat = legCost({ x: 0, z: 0 }, { x: 100, z: 0 });
    expect(flat.time).toBeCloseTo(100 / (5.04 / 3.6), 0);
    const hill = legCost({ x: 0, z: 0 }, { x: 100, z: 0 }, (x) => x * 0.1); // 10% up
    expect(hill.up).toBeCloseTo(10);
    expect(hill.down).toBe(0);
    expect(hill.time).toBeGreaterThan(flat.time * 1.3);
  });
});

describe("nav: graph and route", () => {
  it("keeps walkers off motorways and private ways", () => {
    expect(walkable({ cls: "motorway" })).toBe(false);
    expect(walkable({ cls: "trunk" })).toBe(false);
    expect(walkable({ cls: "path", sub: "steps" })).toBe(true);
    expect(walkable({ cls: "minor", foot: "no" })).toBe(false);
    expect(walkable({ cls: "service", access: "no" })).toBe(false);
    expect(walkable({ cls: "service", access: "no", foot: "yes" })).toBe(true);
  });

  it("joins crossing streets at shared vertices, also when quantized apart by a metre", () => {
    const g = buildGraph(grid());
    expect(g.x.length).toBe(25);
    expect(g.ea.length).toBe(40);
    // the same grid with every east–west line shifted by 0.9 m (tile quantization): still 25 junctions
    const jit = grid().map((w, k) => (k % 2 ? { ...w, pts: w.pts.map((p) => ({ x: p.x + 0.6, z: p.z - 0.6 })) } : w));
    expect(buildGraph(jit).x.length).toBe(25);
  });

  it("joins lines that cross between vertices, and a line ending just short of another (simplified tiles)", () => {
    // an X: two straight lines with no shared vertex
    const x = buildGraph([{ cls: "path", pts: [{ x: -50, z: -50 }, { x: 50, z: 50 }] }, { cls: "path", pts: [{ x: -50, z: 50 }, { x: 50, z: -50 }] }]);
    expect(x.x.length).toBe(5);
    expect(findRoute(x, { x: -50, z: -50 }, { x: 50, z: -50 }, { maxOff: 1 })!.distance).toBeCloseTo(2 * Math.hypot(50, 50));
    // a T: the stem ends 2 m short of the bar
    const t = buildGraph([{ cls: "minor", pts: [{ x: -100, z: 0 }, { x: 100, z: 0 }] }, { cls: "path", pts: [{ x: 30, z: 80 }, { x: 30, z: 2 }] }]);
    expect(t.x.length).toBe(4);
    expect(findRoute(t, { x: -100, z: 0 }, { x: 30, z: 80 }, { maxOff: 1 })!.distance).toBeCloseTo(130 + 80);
  });

  it("doesn't join a bridge to the street under it, but does at its ends", () => {
    const street: Way = { cls: "minor", pts: [{ x: -100, z: 0 }, { x: 0, z: 0 }, { x: 100, z: 0 }] };
    const bridge: Way = { cls: "minor", brunnel: "bridge", layer: 1, pts: [{ x: 0, z: -100 }, { x: 0, z: 0 }, { x: 0, z: 100 }] };
    const g = buildGraph([street, bridge]);
    expect(g.x.length).toBe(6);
    expect(findRoute(g, { x: -100, z: 0 }, { x: 0, z: -100 }, { maxOff: 5 })).toBeNull(); // no way up onto the bridge
  });

  it("finds the shortest walk across the grid, with its turns", () => {
    const g = buildGraph(grid());
    const r = findRoute(g, { x: 0, z: 0 }, { x: 200, z: 300 })!;
    expect(r).not.toBeNull();
    expect(r.distance).toBeCloseTo(500, 0);
    expect(r.time).toBeCloseTo(500 / (5.04 / 3.6), -1);
    // an L or a staircase, but never more than 500 m; every turn a right angle
    for (const t of r.turns) expect(["left", "right"]).toContain(t.dir);
  });

  it("joins a start and end off the network to the nearest street", () => {
    const g = buildGraph(grid());
    const r = findRoute(g, { x: 50, z: -20 }, { x: 330, z: 150 })!;
    expect(r.offStart).toBeCloseTo(20);
    expect(r.offEnd).toBeCloseTo(30);
    expect(r.pts[0]).toEqual({ x: 50, z: -20 });
    expect(r.pts[r.pts.length - 1]).toEqual({ x: 330, z: 150 });
    expect(findRoute(g, { x: 50, z: -20 }, { x: 2000, z: 150 })).toBeNull(); // too far from any street
  });

  it("walks round a hill when the way over it is slower", () => {
    // a 3 × 3 block: the middle street climbs a steep hill, the outer ones stay flat
    const g = buildGraph(grid(3, 100));
    const hill = (x: number, z: number) => Math.max(0, 60 - Math.hypot(x - 100, z - 100) * 1.2);
    const flat = findRoute(g, { x: 100, z: 0 }, { x: 100, z: 200 })!;
    expect(flat.distance).toBeCloseTo(200);
    const r = findRoute(g, { x: 100, z: 0 }, { x: 100, z: 200 }, { heightAt: hill })!;
    expect(r.distance).toBeCloseTo(400); // round the side
    expect(r.up).toBeLessThan(20);
    const steep = findRoute(g, { x: 0, z: 0 }, { x: 200, z: 200 }, { heightAt: (x) => x * 0.15 })!;
    expect(steep.up).toBeCloseTo(30, 0);
    expect(steep.maxGrade).toBeCloseTo(0.15, 2);
  });

  it("names the steps and turns from the street-name layer", () => {
    const g = buildGraph(grid(), [
      { name: "Stradun", pts: [{ x: 0, z: 0 }, { x: 400, z: 0 }] },
      { name: "Od Puča", pts: [{ x: 400, z: 0 }, { x: 400, z: 400 }] },
    ]);
    const r = findRoute(g, { x: 0, z: 0 }, { x: 400, z: 300 })!;
    expect(r.distance).toBeCloseTo(700);
    // (several shortest walks exist; this one is the one along the named streets only if it is as short: check names
    // on whatever was chosen)
    const named = r.steps.filter((s) => s.name).map((s) => s.name);
    for (const n of named) expect(["Stradun", "Od Puča"]).toContain(n);
    const along = buildGraph([{ cls: "minor", pts: [{ x: 0, z: 0 }, { x: 400, z: 0 }] }, { cls: "minor", pts: [{ x: 400, z: 0 }, { x: 400, z: 300 }] }], [
      { name: "Stradun", pts: [{ x: 0, z: 1 }, { x: 400, z: 1 }] }, { name: "Od Puča", pts: [{ x: 401, z: 0 }, { x: 401, z: 300 }] },
    ]);
    const r2 = findRoute(along, { x: 0, z: 0 }, { x: 400, z: 300 })!;
    expect(r2.steps.map((s) => s.name)).toEqual(["Stradun", "Od Puča"]);
    expect(r2.turns).toHaveLength(1);
    expect(r2.turns[0]).toMatchObject({ dir: "right", onto: "Od Puča" });
    expect(r2.turns[0].along).toBeCloseTo(400);
  });

  it("lists the places passed, in order, and words the route without a model", () => {
    const g = buildGraph([{ cls: "path", pts: [{ x: 0, z: 0 }, { x: 600, z: 0 }] }]);
    const r = findRoute(g, { x: 0, z: 0 }, { x: 600, z: 0 }, { heightAt: (x) => x * 0.1 })!;
    const passed = passedPlaces(r, [{ name: "Monastery", x: 450, z: 20 }, { name: "Gate", x: 100, z: -30 }, { name: "Far tower", x: 300, z: 200 }]);
    expect(passed.map((p) => p.name)).toEqual(["Gate", "Monastery"]);
    const f = routeFacts(r, "Fort", passed);
    expect(f.climb_up).toBe("60 m");
    expect(f.places_passed).toEqual(["Gate", "Monastery"]);
    const t = routeTemplate(f);
    expect(t).toContain(f.walking_time);
    expect(t).toContain("60 m up");
    expect(t).toContain("Gate and Monastery");
  });

  it("finds points along and nearest to a polyline", () => {
    const pts = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }], cum = [0, 100, 200];
    expect(pointAlong(pts, cum, 150)).toMatchObject({ x: 100, z: 50 });
    const q = projectOnLine(pts, cum, { x: 120, z: 40 });
    expect(q.along).toBeCloseTo(140); expect(q.d).toBeCloseTo(20);
  });
});

describe("nav: tile clipping", () => {
  it("cuts lines exactly at the tile's edges", () => {
    expect(clipLine([{ x: -10, y: 50 }, { x: 110, y: 50 }], 100)).toEqual([[{ x: 0, y: 50 }, { x: 100, y: 50 }]]);
    // out, in, out again: two pieces
    const pieces = clipLine([{ x: 50, y: -10 }, { x: 50, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 80 }, { x: 50, y: 80 }], 100);
    expect(pieces).toEqual([[{ x: 50, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 50 }], [{ x: 100, y: 80 }, { x: 50, y: 80 }]]);
    expect(clipLine([{ x: 200, y: 200 }, { x: 300, y: 300 }], 100)).toEqual([]);
  });
});
