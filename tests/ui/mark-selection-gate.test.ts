import fs from 'node:fs';
import path from 'node:path';
import { createSelectionGate } from '../../src/ui/overlay/selection-gate';

/**
 * Regression: the "Marker som personoplysning" dialog jumped up and down while text was being selected in the
 * review. Every selectionchange during a mouse drag pushed the half-made selection into the dialog: it was
 * unmounted and mounted again (replaying its rise-in animation) each time the selection went empty and back,
 * and its height followed the length of the live snippet, so its bottom-anchored top edge moved with every
 * wrapped line.
 */
describe('mark dialog selection gate', () => {
  function setup(initial: string | null = null) {
    let current: string | null = initial;
    const commits: Array<string | null> = [];
    const gate = createSelectionGate(
      () => current,
      (value) => commits.push(value),
    );
    return {
      gate,
      commits,
      select(value: string | null) {
        current = value;
        gate.selectionChange();
      },
    };
  }

  test('a mouse drag commits the selection once, when the button is released', () => {
    const { gate, commits, select } = setup();
    gate.pointerDown();
    select(null); // mousedown collapses the old selection
    select('Nør');
    select('Nørrebrogade');
    select('Nørrebrogade 12 i');
    select('Nørrebrogade 12');
    expect(commits).toEqual([]);
    gate.pointerUp();
    expect(commits).toEqual(['Nørrebrogade 12']);
  });

  test('starting a new selection does not close and reopen the dialog mid-drag', () => {
    const { gate, commits, select } = setup('Sebastian');
    select('Sebastian');
    expect(commits).toEqual(['Sebastian']);
    gate.pointerDown();
    select(null);
    select('Gilson');
    gate.pointerUp();
    expect(commits).toEqual(['Sebastian', 'Gilson']);
  });

  test('a click that clears the selection closes the dialog on release', () => {
    const { gate, commits, select } = setup('Sebastian');
    gate.pointerDown();
    select(null);
    gate.pointerUp();
    expect(commits).toEqual([null]);
  });

  test('keyboard selection (no pointer down) still follows at once', () => {
    const { commits, select } = setup();
    select('N');
    select('Nø');
    expect(commits).toEqual(['N', 'Nø']);
  });

  test('a cancelled pointer or a lost window focus does not leave the gate stuck closed', () => {
    const { gate, commits, select } = setup();
    gate.pointerDown();
    select('Mette');
    gate.pointerUp(); // pointercancel and window blur end the gesture the same way
    expect(commits).toEqual(['Mette']);
    select('Mette Holm');
    expect(commits).toEqual(['Mette', 'Mette Holm']);
  });

  test('the snippet box has a fixed height, so the dialog keeps its size whatever is selected', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../src/ui/overlay/overlay-styles.css'), 'utf8');
    const rule = css.match(/\.pk-snippet\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/(^|[\s;])height:\s*4\.5em/);
  });
});
