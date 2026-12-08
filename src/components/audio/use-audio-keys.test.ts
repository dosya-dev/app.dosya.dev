import { afterEach, describe, expect, it } from 'vitest';
import { audioKeyScope } from './use-audio-keys';

afterEach(() => { document.body.innerHTML = ''; });

function setup() {
  document.body.innerHTML = `
    <div id="viewer" tabindex="-1">
      <div id="player">
        <button id="play">Play</button>
        <div id="seek" role="slider" tabindex="0"></div>
        <div role="tablist"><button id="tab" role="tab">Queue</button></div>
      </div>
      <button id="close">Close</button>
      <a id="link" href="/x">Folder</a>
      <input id="field" />
      <div role="menu"><div id="item" role="menuitem" tabindex="-1">Rename</div></div>
    </div>`;
  const $ = (id: string) => document.getElementById(id)!;
  return { $, root: $('player') };
}

describe('audioKeyScope', () => {
  it('no shortcut at all while a field, slider, tab or menu item has focus', () => {
    const { $, root } = setup();
    for (const id of ['field', 'seek', 'tab', 'item']) expect(audioKeyScope($(id), root), id).toEqual({ keys: false, letters: false });
  });

  it('on a button or link: Space and the arrows are left to it', () => {
    const { $, root } = setup();
    expect(audioKeyScope($('close'), root).keys).toBe(false);
    expect(audioKeyScope($('link'), root).keys).toBe(false);
    expect(audioKeyScope($('play'), root).keys).toBe(false);
  });

  it('letters only inside the player, or with no control focused', () => {
    const { $, root } = setup();
    expect(audioKeyScope($('play'), root).letters).toBe(true);
    expect(audioKeyScope($('close'), root).letters).toBe(false);
    expect(audioKeyScope($('link'), root).letters).toBe(false);
    expect(audioKeyScope($('viewer'), root)).toEqual({ keys: true, letters: true });
    expect(audioKeyScope(document.body, root)).toEqual({ keys: true, letters: true });
    expect(audioKeyScope(null, root)).toEqual({ keys: true, letters: true });
  });
});
