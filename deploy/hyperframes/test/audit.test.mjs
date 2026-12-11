import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILIES, classifyFootage, familyOf, stripComments } from '../../../scripts/hyperframes-audit.mjs';

test('comments are ignored when looking for media', () => {
  const html = '<!-- <video src="a.mp4"> --><style>/* <img> */</style><script>\n  // <video>\n</script><div></div>';
  assert.equal(stripComments(html).includes('<video'), false);
  assert.equal(classifyFootage(html, [], []).needsFootage, 'none');
});

test('a video that is not shipped with the item is required, a shipped one is optional', () => {
  assert.equal(classifyFootage('<video src="video.mp4"></video>', ['a.html'], []).needsFootage, 'required');
  assert.equal(classifyFootage('<video src="https://x/y.mp4"></video>', [], []).needsFootage, 'required');
  assert.equal(classifyFootage('<video data-x="1"></video>', [], []).needsFootage, 'required');
  assert.equal(classifyFootage('<video src="assets/a.mp4"></video>', ['assets/a.mp4'], []).needsFootage, 'optional');
});

test('images, image variables and slots make footage optional', () => {
  assert.equal(classifyFootage('<img src="a.png">', [], []).needsFootage, 'optional');
  assert.equal(classifyFootage('<div></div>', [], [{ type: 'image' }]).needsFootage, 'optional');
  assert.equal(classifyFootage('<div data-slot="x"></div>', [], []).needsFootage, 'optional');
  assert.equal(classifyFootage('<audio src="a.mp3"></audio>', [], []).audio, true);
  assert.equal(classifyFootage('<audio src="a.mp3"></audio>', [], []).needsFootage, 'none');
});

test('every id gets exactly one family', () => {
  assert.equal(familyOf('carousel-vision-3', 'hyperframes:block'), 'hf-carousels');
  assert.equal(familyOf('cursor-drag-drop', 'hyperframes:component'), 'hf-ui-mock');
  assert.equal(familyOf('decision-tree', 'hyperframes:example'), 'hf-examples');
  assert.equal(familyOf('heygen-avatar-promo-card', 'hyperframes:block'), 'hf-avatar');
  assert.equal(familyOf('not-a-block', 'hyperframes:block'), null);
  assert.ok(Object.keys(FAMILIES).length >= 20);
});
