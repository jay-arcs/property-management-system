// S8: property photo gallery (upload rules, who can see and change photos, cover, order, remove)
const { client, check, summary } = require('./helpers');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([30, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(18)]);
const seg = (marker, payload) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(payload.length + 2, 2); return Buffer.concat([h, payload]); };
const JPEG_GPS = Buffer.concat([Buffer.from([0xff, 0xd8]),
  seg(0xe1, Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\0\0\0\0\0 GPS 14.5995N 120.9842E', 'latin1')),
  seg(0xdb, Buffer.alloc(65, 1)), seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([0x12, 0x34, 0xff, 0xd9])]);
const png = (name = 'room.png') => ({ name, type: 'image/png', data: PNG });

(async () => {
  const admin = client(), manager = client(), owner = client(), leasing = client(), maint = client(), tenant = client();
  await Promise.all([admin.login('admin@demo.test'), manager.login('manager@demo.test'), owner.login('owner@demo.test'),
    leasing.login('leasing@demo.test'), maint.login('maint@demo.test'), tenant.login('tenant1@demo.test')]);
  const uniq = Date.now() % 1000000;
  const idOf = async (role, email) => (await admin.call('GET', `/api/admin/users?role=${encodeURIComponent(role)}&search=${encodeURIComponent(email)}`)).data.data[0].user_id;
  let r = await admin.call('POST', '/api/properties', { name: `Photo Test ${uniq}`, property_type: 'Apartment', address_line: `${uniq} Gallery St`, city: 'Test City',
    owner_user_id: await idOf('Property Owner', 'owner@demo.test'), manager_user_id: await idOf('Property Manager', 'manager@demo.test') });
  check('setup: property with owner and manager created', r.status === 201, r.status + JSON.stringify(r.data));
  const P = r.data.data.property_id;

  console.log('Uploading');
  r = await admin.upload(`/api/properties/${P}/photos`, {}, png());
  check('administrator cannot upload (403)', r.status === 403, r.status);
  r = await owner.upload(`/api/properties/${P}/photos`, {}, png());
  check('owner cannot upload (403)', r.status === 403, r.status);
  r = await leasing.upload(`/api/properties/${P}/photos`, {}, png());
  check('leasing officer cannot upload (403)', r.status === 403, r.status);
  r = await manager.upload(`/api/properties/${P}/photos`, {}, { name: 'fake.jpg', type: 'image/jpeg', data: Buffer.from('just text pretending to be a photo') });
  check('text file named .jpg is rejected (400)', r.status === 400, r.status);
  r = await manager.upload(`/api/properties/${P}/photos`, {}, { name: 'broken.jpg', type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) });
  check('broken JPEG is rejected (400)', r.status === 400, r.status);
  r = await manager.upload(`/api/properties/${P}/photos`, {}, null);
  check('missing file is rejected (400)', r.status === 400, r.status);
  r = await manager.upload(`/api/properties/${P}/photos`, { caption: 'x'.repeat(151) }, png());
  check('caption over 150 characters is rejected (400)', r.status === 400, r.status);
  r = await manager.upload(`/api/properties/${P}/photos`, {}, { name: 'big.png', type: 'image/png', data: Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]) });
  check('photo over 5 MB is rejected (413)', r.status === 413, r.status);

  r = await manager.upload(`/api/properties/${P}/photos`, { caption: 'Lobby' }, { name: '../../evil/lobby.jpg', type: 'image/jpeg', data: JPEG_GPS });
  check('manager uploads a JPEG (201), first photo becomes the cover', r.status === 201 && r.data.data.is_cover === true, r.status + JSON.stringify(r.data));
  const J = r.data.data && r.data.data.photo_id;
  r = await manager.upload(`/api/properties/${P}/photos`, { caption: 'Pool' }, png());
  check('manager uploads a PNG (201), not the cover', r.status === 201 && r.data.data.is_cover === false, r.status);
  const A = r.data.data && r.data.data.photo_id;
  r = await manager.upload(`/api/properties/${P}/photos`, {}, { name: 'roof.webp', type: 'image/webp', data: WEBP });
  check('manager uploads a WebP (201)', r.status === 201, r.status);
  const W = r.data.data && r.data.data.photo_id;

  console.log('Viewing');
  r = await manager.raw('GET', `/api/property-photos/${J}`);
  check('JPEG is served (200)', r.status === 200 && r.headers.get('content-type') === 'image/jpeg', r.status);
  check('location data was removed from the stored JPEG', !r.body.includes('GPS 14.5995') && r.body[0] === 0xff && r.body[1] === 0xd8);
  check('image is shown inline with nosniff', /^inline/.test(r.headers.get('content-disposition') || '') && r.headers.get('x-content-type-options') === 'nosniff');
  r = await owner.raw('GET', `/api/property-photos/${A}`);
  check('owner of the property can see a photo (200)', r.status === 200 && r.body.equals(PNG), r.status);
  r = await admin.call('GET', `/api/properties/${P}/photos`);
  check('administrator can list photos (200, 3 photos)', r.status === 200 && r.data.data.length === 3, r.status);
  r = await leasing.call('GET', `/api/properties/${P}/photos`);
  check('leasing officer not on this property gets 404', r.status === 404, r.status);
  r = await leasing.raw('GET', `/api/property-photos/${A}`);
  check('leasing officer not on this property cannot open a photo (404)', r.status === 404, r.status);
  r = await maint.call('GET', `/api/properties/${P}/photos`);
  check('maintenance staff cannot list photos (403)', r.status === 403, r.status);
  r = await tenant.raw('GET', `/api/property-photos/${A}`);
  check('tenant cannot open a photo (403)', r.status === 403, r.status);
  r = await client().raw('GET', `/api/property-photos/${A}`);
  check('anonymous request is refused (401)', r.status === 401, r.status);

  console.log('Cover, order, caption');
  r = await owner.call('PUT', `/api/property-photos/${A}`, { cover: true });
  check('owner cannot change photos (403)', r.status === 403, r.status);
  r = await manager.call('PUT', `/api/property-photos/${A}`, { cover: true });
  check('manager sets a new cover (200)', r.status === 200 && r.data.data.is_cover === true, r.status);
  r = await manager.call('GET', `/api/properties/${P}/photos`);
  check('only one cover at a time', r.data.data.filter((p) => p.is_cover).map((p) => p.photo_id).join() === String(A), JSON.stringify(r.data.data.map((p) => [p.photo_id, p.is_cover])));
  r = await manager.call('GET', `/api/properties?search=${encodeURIComponent(`Photo Test ${uniq}`)}`);
  check('property list shows the cover photo id', r.data.data[0] && String(r.data.data[0].cover_photo_id) === String(A), JSON.stringify(r.data.data[0]));
  r = await manager.call('PUT', `/api/property-photos/${W}`, { move: 'earlier' });
  r = await manager.call('GET', `/api/properties/${P}/photos`);
  check('move earlier swaps the order', r.data.data.map((p) => p.photo_id).join() === [J, W, A].join(), r.data.data.map((p) => p.photo_id).join());
  r = await manager.call('PUT', `/api/property-photos/${J}`, { caption: 'Main lobby' });
  check('caption can be changed (200)', r.status === 200 && r.data.data.caption === 'Main lobby', r.status);
  r = await manager.call('PUT', `/api/property-photos/${J}`, { move: 'sideways' });
  check('unknown move is rejected (400)', r.status === 400, r.status);

  console.log('Limit and remove');
  for (let i = 0; i < 7; i++) await manager.upload(`/api/properties/${P}/photos`, {}, png(`extra${i}.png`));
  r = await manager.call('GET', `/api/properties/${P}/photos`);
  check('setup: 10 photos', r.data.data.length === 10, r.data.data.length);
  r = await manager.upload(`/api/properties/${P}/photos`, {}, png());
  check('11th photo is refused (409)', r.status === 409, r.status);
  r = await owner.call('POST', `/api/property-photos/${A}/remove`);
  check('owner cannot remove photos (403)', r.status === 403, r.status);
  r = await manager.call('POST', `/api/property-photos/${A}/remove`);
  check('manager removes the cover photo (200)', r.status === 200, r.status);
  r = await manager.call('GET', `/api/properties/${P}/photos`);
  check('removed photo is gone from the list and another photo is the cover',
    r.data.data.length === 9 && !r.data.data.some((p) => p.photo_id === A) && r.data.data.filter((p) => p.is_cover).length === 1, JSON.stringify(r.data.data.map((p) => [p.photo_id, p.is_cover])));
  r = await manager.raw('GET', `/api/property-photos/${A}`);
  check('removed photo can no longer be opened (404)', r.status === 404, r.status);
  r = await manager.call('POST', `/api/property-photos/${A}/remove`);
  check('removing it again gives 404', r.status === 404, r.status);
  r = await manager.call('DELETE', `/api/property-photos/${J}`);
  check('there is no way to delete a photo (404)', r.status === 404, r.status);

  r = await admin.call('POST', `/api/properties/${P}/archive`);
  check('cleanup: test property archived', r.status === 200, r.status);
  r = await manager.upload(`/api/properties/${P}/photos`, {}, png());
  check('archived property accepts no new photos (409)', r.status === 409, r.status);
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
