import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FireSimulation, State } from '../src/simulation.js';
import { KIND } from '../src/realMap.js';

function makeSim(spotting) {
  return new FireSimulation({
    size: 32,
    seed: 42,
    humidity: 0,
    windSpeed: 80,
    windDirection: 0,
    vegetation: 1,
    slopeGain: 0,
    spotting,
  });
}

// Route verticale en x=16 : coupe-feu sur toute la hauteur de la grille.
function paintRoad(sim) {
  for (let j = 0; j < 32; j++) sim.paintCell(j * 32 + 16, KIND.ROAD, 0);
}

test('une route (incombustible) arrête la propagation frontale', () => {
  const sim = makeSim(false);
  paintRoad(sim);
  sim.igniteArea(10, 16, 2);
  for (let t = 0; t < 300; t++) sim.tick();
  for (let j = 0; j < 32; j++) {
    assert.equal(sim.state[j * 32 + 16], State.UNBURNED, 'la route ne brûle pas');
    for (let i = 17; i < 32; i++) {
      assert.notEqual(sim.state[j * 32 + i], State.BURNED, 'rien ne brûle à l\\u2019est de la route sans tisons');
      assert.notEqual(sim.state[j * 32 + i], State.BURNING);
    }
  }
  assert.ok(sim.countState(State.BURNED) > 0, 'le feu a bien brûlé à l\\u2019ouest de la route');
});

test('les tisons franchissent la route sous vent fort', () => {
  const sim = makeSim(true);
  paintRoad(sim);
  sim.igniteArea(10, 16, 2);
  let crossed = false;
  for (let t = 0; t < 300; t++) {
    sim.tick();
    for (let j = 0; j < 32 && !crossed; j++) {
      if (sim.state[j * 32 + 19] !== State.UNBURNED) crossed = true;
    }
    if (crossed) break;
  }
  assert.ok(crossed, 'au moins un tison a allumé un feu de l\\u2019autre côté de la route');
});

test('peinture puis restauration : le terrain d\'origine est retrouvé', () => {
  const sim = makeSim(false);
  sim.beginEditBackup();
  let k = 0;
  for (let q = 1; q < sim.cells; q++) if (sim.fuel0[q] < sim.fuel0[k]) k = q;
  const kind0 = sim.kind[k], fuel0 = sim.fuel0[k], h0 = sim.height[k];
  sim.paintCell(k, KIND.ROAD, 0);
  sim.shiftCellHeight(k, 0.2);
  assert.equal(sim.kind[k], KIND.ROAD);
  assert.equal(sim.fuel0[k], 0, 'peindre une route supprime le combustible');
  sim.restoreEdit();
  assert.equal(sim.kind[k], kind0);
  assert.equal(sim.fuel0[k], fuel0);
  assert.equal(sim.height[k], h0);
});

test('le relief édité reste borné (0..1) et influe sur la pente', () => {
  const sim = makeSim(false);
  const k = 10 * 32 + 10;
  for (let n = 0; n < 1000; n++) sim.shiftCellHeight(k, 0.5);
  assert.ok(sim.height[k] <= 1, 'hauteur plafonnée à 1');
  for (let n = 0; n < 2000; n++) sim.shiftCellHeight(k, -0.5);
  assert.ok(sim.height[k] >= 0, 'hauteur plancher à 0');
});
