import { createHash } from 'node:crypto';

const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: key,
  CLOUDINARY_API_SECRET: secret, APP_PASSWORD } = process.env;
const base = `https://api.cloudinary.com/v1_1/${cloud}`;
const libraryRoot = 'iplay_library_collections';
const libraryCoverPrefix = 'iplay_library_cover_';
const songCoverRoot = 'iplay_song_covers';
const movieCoverPrefix = 'iplay_movie_cover_';
const visitorRoot = 'iplay_registered_users';
const visitorPrefix = 'iplay_user_';

const isValidLibraryName = name =>
  typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80 &&
  !/[\/\\]/.test(name.trim());
const isValidSongName = name =>
  typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 255 &&
  !name.trim().includes('/');
const isValidMusicDirectorName = name =>
  typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 255 &&
  !name.includes('|');
const isValidVisitorName = name =>
  typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80 &&
  !/[\u0000-\u001f\u007f]/.test(name);
const isValidVisitorId = id =>
  typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const libraryPath = name => `${libraryRoot}/${name.trim()}`;
const libraryTag = name =>
  'iplay_library_' + createHash('sha1').update(name.trim().toLowerCase()).digest('hex').slice(0, 20);
const songCoverPublicId = id =>
  'iplay_song_cover_' + createHash('sha256').update(id).digest('hex');
const libraryCoverPublicId = tag => `${libraryCoverPrefix}${tag}`;
const movieCoverPublicId = folder =>
  movieCoverPrefix + createHash('sha256').update(folder).digest('hex');

async function cld(path, method = 'GET', body, notFoundAsNull = false) {
  const r = await fetch(base + path, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64'),
      'Content-Type': 'application/json'
    },
    body: body && JSON.stringify(body)
  });
  const response = await r.text();
  let d;
  try {
    d = response ? JSON.parse(response) : {};
  } catch {
    throw new Error(`Cloudinary returned a non-JSON response (${r.status}) for ${method} ${path}.`);
  }
  if (!r.ok) {
    if (notFoundAsNull && r.status === 404) return null;
    throw new Error(d.error?.message || 'Cloudinary error');
  }
  return d;
}

async function addTag(tag, ids) {
  const params = new URLSearchParams();
  params.set('tag', tag);
  params.set('command', 'add');
  params.set('type', 'upload');
  ids.forEach(id => params.append('public_ids[]', id));

  const r = await fetch(base + '/video/tags', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params.toString()
  });
  const response = await r.text();
  let d;
  try {
    d = response ? JSON.parse(response) : {};
  } catch {
    throw new Error(`Cloudinary returned a non-JSON response (${r.status}) while adding songs to a library.`);
  }
  if (!r.ok) throw new Error(d.error?.message || 'Cloudinary could not add songs to the library.');
  return d;
}

async function addTags(tag, ids) {
  for (let i = 0; i < ids.length; i += 100) {
    await addTag(tag, ids.slice(i, i + 100));
  }
}

async function removeTag(tag, ids) {
  for (let i = 0; i < ids.length; i += 100) {
    const params = new URLSearchParams();
    params.set('tag', tag);
    params.set('command', 'remove');
    params.set('type', 'upload');
    ids.slice(i, i + 100).forEach(id => params.append('public_ids[]', id));

    const r = await fetch(base + '/video/tags', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });
    const response = await r.text();
    let d;
    try {
      d = response ? JSON.parse(response) : {};
    } catch {
      throw new Error(`Cloudinary returned a non-JSON response (${r.status}) while removing songs from a library.`);
    }
    if (!r.ok) throw new Error(d.error?.message || 'Cloudinary could not remove songs from the library.');
  }
}

async function updateAsset(publicId, updates) {
  const params = {
    ...updates,
    public_id: publicId,
    timestamp: Math.floor(Date.now() / 1000),
    type: 'upload'
  };
  const signatureText = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('&');
  const form = new URLSearchParams({
    ...params,
    api_key: key,
    signature: createHash('sha1').update(signatureText + secret).digest('hex')
  });
  const r = await fetch(base + '/video/explicit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const response = await r.text();
  let d;
  try {
    d = response ? JSON.parse(response) : {};
  } catch {
    throw new Error(`Cloudinary returned a non-JSON response (${r.status}) while updating a song.`);
  }
  if (!r.ok) throw new Error(d.error?.message || 'Cloudinary could not update a song.');
  return d;
}

function signUpload(params, resourceType = 'image') {
  const signatureText = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('&');
  return {
    url: base + `/${resourceType}/upload`,
    fields: {
      ...params,
      api_key: key,
      signature: createHash('sha1').update(signatureText + secret).digest('hex')
    }
  };
}

async function pages(path, field, params) {
  let out = [], next_cursor;
  do {
    const d = await cld(path, 'POST', { ...params, max_results: 500, next_cursor });
    out = out.concat(d[field]);
    next_cursor = d.next_cursor;
  } while (next_cursor);
  return out;
}

async function resourcesInAssetFolder(folder) {
  const escapedFolder = folder.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return pages('/resources/search', 'resources', {
    expression: `asset_folder:"${escapedFolder}"`,
    with_field: ['context']
  });
}

async function resourcesByPrefix(resourceType, prefix) {
  let out = [];
  let nextCursor;
  do {
    const query = new URLSearchParams({ prefix, max_results: '500', context: 'true' });
    if (nextCursor) query.set('next_cursor', nextCursor);
    const response = await cld(`/resources/${resourceType}/upload?${query.toString()}`);
    out = out.concat(response.resources || []);
    nextCursor = response.next_cursor;
  } while (nextCursor);
  return out;
}

async function library(includeMovieCovers = false) {
  const [songs, folders, images, movieImages] = await Promise.all([
    pages('/resources/search', 'resources', {
      expression: 'resource_type:video',
      with_field: ['tags', 'context']
    }),
    cld('/folders/search?max_results=500'),
    pages('/resources/search', 'resources', {
      expression: `resource_type:image AND (public_id=${libraryCoverPrefix}* OR asset_folder:${libraryRoot}/*)`,
      with_field: ['context']
    }),
    includeMovieCovers ? pages('/resources/search', 'resources', {
      expression: `resource_type:image AND (public_id=${movieCoverPrefix}* OR context.cover_type=movie)`,
      with_field: ['context']
    }) : Promise.resolve([])
  ]);
  const audioFormats = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'opus']);
  const audio = songs.filter(s => {
    const format = (s.format || s.secure_url?.split('.').pop()?.split(/[?#]/)[0] || '').toLowerCase();
    return audioFormats.has(format);
  });
  const libraryCovers = images.filter(image =>
    image.public_id?.includes(libraryCoverPrefix) ||
    image.asset_folder?.startsWith(libraryRoot + '/')
  );
  const coversByFolder = new Map(libraryCovers.map(image => [image.asset_folder, image]));
  const movieCovers = movieImages
    .filter(image =>
      image.public_id?.includes(movieCoverPrefix) ||
      image.context?.custom?.cover_type === 'movie'
    )
    .map(image => ({
      folder: image.asset_folder,
      coverUrl: image.secure_url,
      public_id: image.public_id
    }));
  return {
    folders: folders.folders
      .map(f => f.path)
      .filter(path =>
        path !== libraryRoot && !path.startsWith(libraryRoot + '/') &&
        path !== songCoverRoot && !path.startsWith(songCoverRoot + '/') &&
        path !== visitorRoot && !path.startsWith(visitorRoot + '/')
      )
      .sort(),
    libraries: folders.folders
      .filter(f => f.path.startsWith(libraryRoot + '/'))
      .map(f => {
        const name = f.path.slice(libraryRoot.length + 1);
        const tag = libraryTag(name);
        const cover = coversByFolder.get(f.path) ||
          libraryCovers.find(image =>
            image.public_id === libraryCoverPublicId(tag) ||
            image.public_id?.endsWith('/' + libraryCoverPublicId(tag))
          );
        return {
          name,
          tag,
          coverUrl: cover?.secure_url || '',
          coverAssetId: cover?.public_id || ''
        };
      })
      .filter(item => !item.name.includes('/'))
      .sort((a, b) => a.name.localeCompare(b.name)),
    movieCovers,
    songs: audio.map(s => {
      const folder = s.asset_folder ?? s.folder ?? '';
      return {
        id: s.public_id, url: s.secure_url,
        name: s.display_name || s.public_id,
        musicDirector: s.context?.custom?.music_director || '',
        coverUrl: s.context?.custom?.cover_url || '',
        context: s.context?.custom || {},
        folder: folder === libraryRoot ? '' : folder,
        tags: s.tags || []
      };
    }),
    libraryCovers
  };
}

async function findLibraryByName(name) {
  const expectedName = name.trim().toLowerCase();
  // Cloudinary's folder listing can briefly lag behind a successful folder create.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await cld('/folders/search?max_results=500');
    const folder = response.folders.find(item =>
      item.path.startsWith(libraryRoot + '/') &&
      item.path.slice(libraryRoot.length + 1).toLowerCase() === expectedName
    );
    if (folder) return folder.path.slice(libraryRoot.length + 1);
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 200));
  }
  return null;
}

async function deleteEmptyFolder(path) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await cld('/folders/' + encodePath(path), 'DELETE');
      return;
    } catch (error) {
      if (!String(error.message).toLowerCase().includes('folder is not empty') || attempt === 4) throw error;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
}

const removeResources = async (ids, resourceType) => {
  for (let i = 0; i < ids.length; i += 100) {
    const q = ids.slice(i, i + 100).map(id => 'public_ids[]=' + encodeURIComponent(id)).join('&');
    await cld(`/resources/${resourceType}/upload?` + q, 'DELETE');
  }
};
const removeSongs = async ids => {
  await removeResources(ids, 'video');
  await removeResources(ids.map(songCoverPublicId), 'image');
};

function isSongCoverUrl(url, id) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    const filename = parsed.pathname.split('/').pop() || '';
    return parsed.protocol === 'https:' &&
      parsed.hostname === 'res.cloudinary.com' &&
      parsed.pathname.includes('/image/upload/') &&
      filename.replace(/\.[^.]+$/, '') === songCoverPublicId(id);
  } catch {
    return false;
  }
}
const encodePath = p => p.split('/').map(encodeURIComponent).join('/');
const visitorPublicId = visitorId =>
  `${visitorRoot}/${visitorPrefix}${createHash('sha256').update(visitorId).digest('hex')}.json`;
const visitorPublicIds = visitorId => {
  const currentId = visitorPublicId(visitorId);
  const legacyId = currentId.slice(visitorRoot.length + 1, -5);
  return [currentId, `${visitorRoot}/${legacyId}`, legacyId + '.json', legacyId];
};
async function findVisitorResource(visitorId) {
  for (const publicId of visitorPublicIds(visitorId)) {
    const resource = await cld(`/resources/raw/upload/${encodePath(publicId)}`, 'GET', undefined, true);
    if (resource) return resource;
  }
  return null;
}
function visitorFromResource(resource) {
  const context = resource.context?.custom || resource.context || {};
  let name = '';
  try {
    name = Buffer.from(context.name_b64 || '', 'base64url').toString('utf8');
  } catch {
    throw new Error('The saved visitor record has an invalid name.');
  }
  if (context.visitor_registry !== 'iplay' || !isValidVisitorName(name) ||
    !Number.isFinite(Date.parse(context.first_visit || ''))) {
    throw new Error('The saved visitor record is incomplete.');
  }
  return { name, firstVisit: context.first_visit };
}
async function uploadVisitorRecord(publicId, name, firstVisit, overwrite = false) {
  const { url, fields } = signUpload({
    timestamp: Math.floor(Date.now() / 1000),
    public_id: publicId,
    asset_folder: visitorRoot,
    context: `visitor_registry=iplay|name_b64=${Buffer.from(name, 'utf8').toString('base64url')}|first_visit=${firstVisit}`,
    overwrite: overwrite ? 'true' : 'false'
  }, 'raw');
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.append(key, value));
  form.append('file', new Blob(['{}'], { type: 'application/json' }), 'visitor.json');

  const response = await fetch(url, { method: 'POST', body: form });
  const responseBody = await response.text();
  let uploaded;
  try {
    uploaded = responseBody ? JSON.parse(responseBody) : {};
  } catch {
    throw new Error(`Cloudinary returned a non-JSON response (${response.status}) while registering a visitor.`);
  }
  if (!response.ok) {
    throw new Error(uploaded.error?.message || 'Cloudinary could not save the visitor record.');
  }
  if (uploaded.public_id !== publicId ||
    (uploaded.asset_folder && uploaded.asset_folder !== visitorRoot)) {
    throw new Error('Cloudinary saved the visitor record in an unexpected location.');
  }
}
async function storeVisitor(visitorId, name) {
  const publicId = visitorPublicId(visitorId);
  const existing = await findVisitorResource(visitorId);
  if (existing) {
    const user = visitorFromResource(existing);
    const needsRelocation = existing.public_id !== publicId ||
      (existing.asset_folder && existing.asset_folder !== visitorRoot);
    if (needsRelocation) {
      const alreadyAtTarget = existing.public_id === publicId;
      await uploadVisitorRecord(publicId, user.name, user.firstVisit, alreadyAtTarget);
      if (!alreadyAtTarget) await removeResources([existing.public_id], 'raw');
    }
    return user;
  }

  const firstVisit = new Date().toISOString();
  try {
    await uploadVisitorRecord(publicId, name, firstVisit);
  } catch (error) {
    const alreadyCreated = await findVisitorResource(visitorId);
    if (alreadyCreated) return visitorFromResource(alreadyCreated);
    throw error;
  }
  return { name, firstVisit };
}
async function registeredVisitors() {
  const resources = await resourcesByPrefix('raw', `${visitorRoot}/${visitorPrefix}`);
  return resources
    .filter(resource => (resource.context?.custom || resource.context)?.visitor_registry === 'iplay')
    .map(resource => visitorFromResource(resource))
    .sort((a, b) => b.firstVisit.localeCompare(a.firstVisit));
}
const renameAssetFolder = (from, to) =>
  cld(`/folders/${encodePath(from)}`, 'PUT', { to_folder: to });

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const current = await library(true);
      return res.json({
        folders: current.folders,
        libraries: current.libraries.map(({ coverAssetId, ...item }) => item),
        movieCovers: current.movieCovers.map(({ public_id, ...movie }) => movie),
        songs: current.songs.map(({ context, ...song }) => song)
      });
    }
    const { action, password, folder, id, ids, name, visitorId, songIds, libraryName, libraryTags, displayName, musicDirector, newName, movieName, coverUrl, coverPublicId } = req.body;
    if (action === 'registerUser') {
      if (!isValidVisitorId(visitorId) || !isValidVisitorName(name)) {
        return res.status(400).json({ error: 'Enter a valid name to register.' });
      }
      const user = await storeVisitor(visitorId, name.trim());
      return res.json({ ok: true, user });
    }
    if (!APP_PASSWORD || password !== APP_PASSWORD) return res.status(401).json({ error: 'Wrong password' });

    if (action === 'listUsers') {
      return res.json({ users: await registeredVisitors() });
    }
    if (action === 'sign') {
      if (libraryName && !isValidLibraryName(libraryName)) {
        return res.status(400).json({ error: 'Invalid library name' });
      }
      const cleanDisplayName = typeof displayName === 'string' ? displayName.trim() : '';
      if (displayName !== undefined && !isValidSongName(displayName)) {
        return res.status(400).json({ error: 'Enter a song name up to 255 characters without slashes.' });
      }
      if (musicDirector !== undefined && !isValidMusicDirectorName(musicDirector)) {
        return res.status(400).json({ error: 'Enter a music director name up to 255 characters without vertical bars.' });
      }
      if (libraryTags !== undefined && (!Array.isArray(libraryTags) || libraryTags.some(tag => typeof tag !== 'string'))) {
        return res.status(400).json({ error: 'Choose a valid list of playlists.' });
      }
      const current = libraryTags?.length ? await library() : null;
      const validLibraryTags = new Set((current?.libraries || []).map(item => item.tag));
      if ((libraryTags || []).some(tag => !validLibraryTags.has(tag))) {
        return res.status(400).json({ error: 'One or more selected playlists are no longer available. Refresh and try again.' });
      }
      const params = { timestamp: Math.floor(Date.now() / 1000) };
      if (displayName !== undefined) params.display_name = cleanDisplayName;
      else params.use_filename_as_display_name = 'true';
      if (musicDirector !== undefined) params.context = `music_director=${musicDirector.trim()}`;
      if (libraryName) params.asset_folder = libraryPath(libraryName);
      else if (folder) params.asset_folder = folder;
      if (libraryName) params.tags = libraryTag(libraryName);
      else if (libraryTags?.length) params.tags = [...new Set(libraryTags)].join(',');
      const text = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('&');
      const signature = createHash('sha1').update(text + secret).digest('hex');
      return res.json({ url: base + '/video/upload', fields: { ...params, api_key: key, signature } });
    }
    if (action === 'signSongCover') {
      if (typeof id !== 'string' || !id || id.length > 1024) {
        return res.status(400).json({ error: 'Choose a valid song.' });
      }
      const song = await cld(`/resources/video/upload/${encodePath(id)}`);
      const audioFormats = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'opus']);
      if (!audioFormats.has(String(song.format || '').toLowerCase())) {
        return res.status(404).json({ error: 'That song is no longer available.' });
      }
      return res.json(signUpload({
        timestamp: Math.floor(Date.now() / 1000),
        public_id: songCoverPublicId(id),
        asset_folder: songCoverRoot,
        overwrite: 'true'
      }));
    }
    if (action === 'setSongCover') {
      if (typeof id !== 'string' || !id || id.length > 1024 || !isSongCoverUrl(coverUrl, id)) {
        return res.status(400).json({ error: 'Upload a valid cover image for this song.' });
      }
      const song = await cld(`/resources/video/upload/${encodePath(id)}`);
      const audioFormats = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'opus']);
      if (!audioFormats.has(String(song.format || '').toLowerCase())) {
        return res.status(404).json({ error: 'That song is no longer available.' });
      }
      const context = {
        ...(song.context?.custom || {}),
        cover_url: coverUrl
      };
      const contextValue = Object.entries(context).map(([field, value]) => `${field}=${value}`).join('|');
      await updateAsset(id, { context: contextValue });
      return res.json({ ok: true, coverUrl });
    }
    if (action === 'signLibraryCover') {
      if (!isValidLibraryName(libraryName)) {
        return res.status(400).json({ error: 'Choose a valid playlist.' });
      }
      const targetName = await findLibraryByName(libraryName);
      if (!targetName) return res.status(404).json({ error: 'That playlist is no longer available.' });
      const targetFolder = libraryPath(targetName);
      const existingCover = (await pages('/resources/search', 'resources', {
        expression: `resource_type:image AND asset_folder:${targetFolder}`,
        with_field: ['context']
      })).find(image => image.context?.custom?.cover_type === 'library');
      return res.json(signUpload({
        timestamp: Math.floor(Date.now() / 1000),
        public_id: existingCover?.public_id || libraryCoverPublicId(libraryTag(targetName)),
        asset_folder: targetFolder,
        context: 'cover_type=library',
        overwrite: 'true'
      }));
    }
    if (action === 'setLibraryCover') {
      if (!isValidLibraryName(libraryName)) {
        return res.status(400).json({ error: 'Choose a valid playlist.' });
      }
      const targetName = await findLibraryByName(libraryName);
      if (!targetName) return res.status(404).json({ error: 'That playlist is no longer available.' });
      if (typeof coverPublicId !== 'string' || typeof coverUrl !== 'string') {
        return res.status(400).json({ error: 'Upload a cover image for this playlist.' });
      }
      const image = await cld(`/resources/image/upload/${encodePath(coverPublicId)}`);
      if (image.asset_folder !== libraryPath(targetName) ||
        image.context?.custom?.cover_type !== 'library' ||
        image.secure_url !== coverUrl) {
        return res.status(400).json({ error: 'The uploaded cover image does not match this playlist.' });
      }
      return res.json({ ok: true, coverUrl: image.secure_url });
    }
    if (action === 'signMovieCover') {
      if (!isValidLibraryName(movieName)) {
        return res.status(400).json({ error: 'Choose a valid movie.' });
      }
      const current = await library(true);
      const target = current.folders.find(path =>
        !path.includes('/') && path.toLowerCase() === movieName.trim().toLowerCase()
      );
      if (!target) return res.status(404).json({ error: 'That movie is no longer available.' });
      const existingCover = current.movieCovers.find(image => image.folder === target);
      return res.json(signUpload({
        timestamp: Math.floor(Date.now() / 1000),
        public_id: existingCover?.public_id || movieCoverPublicId(target),
        asset_folder: target,
        context: 'cover_type=movie',
        overwrite: 'true'
      }));
    }
    if (action === 'setMovieCover') {
      if (!isValidLibraryName(movieName)) {
        return res.status(400).json({ error: 'Choose a valid movie.' });
      }
      const current = await library(true);
      const target = current.folders.find(path =>
        !path.includes('/') && path.toLowerCase() === movieName.trim().toLowerCase()
      );
      if (!target) return res.status(404).json({ error: 'That movie is no longer available.' });
      if (typeof coverPublicId !== 'string' || typeof coverUrl !== 'string') {
        return res.status(400).json({ error: 'Upload a logo for this movie.' });
      }
      const image = await cld(`/resources/image/upload/${encodePath(coverPublicId)}`);
      if (image.asset_folder !== target ||
        image.context?.custom?.cover_type !== 'movie' ||
        image.secure_url !== coverUrl) {
        return res.status(400).json({ error: 'The uploaded logo does not match this movie.' });
      }
      return res.json({ ok: true, coverUrl: image.secure_url });
    }
    if (action === 'createLibrary') {
      if (!isValidLibraryName(name)) {
        return res.status(400).json({ error: 'Enter a library name up to 80 characters without slashes.' });
      }
      if (!Array.isArray(songIds)) {
        return res.status(400).json({ error: 'Choose a valid list of songs.' });
      }
      const cleanName = name.trim();
      const current = await library();
      const existingLibrary = current.libraries.find(item => item.name.toLowerCase() === cleanName.toLowerCase());
      const canonicalName = existingLibrary?.name || cleanName;
      const uniqueIds = [...new Set(songIds)];
      const availableIds = new Set(current.songs.map(song => song.id));
      if (uniqueIds.some(songId => typeof songId !== 'string' || !availableIds.has(songId))) {
        return res.status(400).json({ error: 'One or more selected songs are no longer available. Refresh and try again.' });
      }

      if (!existingLibrary) await cld('/folders/' + encodePath(libraryPath(canonicalName)), 'POST');
      const tag = libraryTag(canonicalName);
      await addTags(tag, uniqueIds);
      return res.json({
        ok: true,
        created: !existingLibrary,
        library: { name: canonicalName, tag },
        added: uniqueIds.length
      });
    }
    if (action === 'setSongPlaylists') {
      if (typeof id !== 'string' || !id || !Array.isArray(libraryTags) || libraryTags.some(tag => typeof tag !== 'string')) {
        return res.status(400).json({ error: 'Choose a valid song and playlist list.' });
      }
      const current = await library();
      const song = current.songs.find(item => item.id === id);
      if (!song) return res.status(404).json({ error: 'That song is no longer available.' });
      const validLibraryTags = new Set(current.libraries.map(item => item.tag));
      const desiredTags = [...new Set(libraryTags)];
      if (desiredTags.some(tag => !validLibraryTags.has(tag))) {
        return res.status(400).json({ error: 'One or more selected playlists are no longer available. Refresh and try again.' });
      }
      const currentTags = song.tags.filter(tag => validLibraryTags.has(tag));
      const toAdd = desiredTags.filter(tag => !currentTags.includes(tag));
      const toRemove = currentTags.filter(tag => !desiredTags.includes(tag));
      for (const tag of toAdd) await addTags(tag, [id]);
      for (const tag of toRemove) await removeTag(tag, [id]);
      return res.json({ ok: true, libraryTags: desiredTags });
    }
    if (action === 'createMovie') {
      if (!isValidLibraryName(name)) {
        return res.status(400).json({ error: 'Enter a movie name up to 80 characters without slashes.' });
      }
      const cleanName = name.trim();
      if ([libraryRoot, songCoverRoot].some(root => cleanName.toLowerCase() === root.toLowerCase())) {
        return res.status(400).json({ error: 'That movie name is reserved.' });
      }
      const current = await library();
      const existingMovie = current.folders.find(folder => folder.toLowerCase() === cleanName.toLowerCase());
      const canonicalName = existingMovie || cleanName;
      if (!existingMovie) await cld('/folders/' + encodePath(canonicalName), 'POST');
      return res.json({
        ok: true,
        created: !existingMovie,
        movie: { name: canonicalName }
      });
    }
    if (action === 'renameSong') {
      if (typeof id !== 'string' || !id || !isValidSongName(newName)) {
        return res.status(400).json({ error: 'Enter a song name up to 255 characters without slashes.' });
      }
      const current = await library();
      const song = current.songs.find(item => item.id === id);
      if (!song) return res.status(404).json({ error: 'That song is no longer available.' });
      const cleanName = newName.trim();
      if (song.name !== cleanName) await updateAsset(song.id, { display_name: cleanName });
      return res.json({ ok: true, song: { id: song.id, name: cleanName } });
    }
    if (action === 'renameMovie') {
      if (!isValidLibraryName(movieName) || !isValidLibraryName(newName)) {
        return res.status(400).json({ error: 'Enter a movie name up to 80 characters without slashes.' });
      }
      const oldName = movieName.trim();
      const cleanName = newName.trim();
      if ([libraryRoot, songCoverRoot].some(root => cleanName.toLowerCase() === root.toLowerCase())) {
        return res.status(400).json({ error: 'That movie name is reserved.' });
      }
      if (oldName.toLowerCase() === cleanName.toLowerCase()) {
        return res.status(400).json({ error: 'Choose a different movie name.' });
      }
      const current = await library();
      const existingMovie = current.folders.find(folder => folder.toLowerCase() === oldName.toLowerCase());
      if (!existingMovie) return res.status(404).json({ error: 'That movie is no longer available.' });
      if (current.folders.some(folder => folder.toLowerCase() === cleanName.toLowerCase())) {
        return res.status(409).json({ error: 'A movie with that name already exists.' });
      }
      await renameAssetFolder(existingMovie, cleanName);
      return res.json({ ok: true, movie: { name: cleanName } });
    }
    if (action === 'renameLibrary') {
      if (!isValidLibraryName(libraryName) || !isValidLibraryName(newName)) {
        return res.status(400).json({ error: 'Enter a library name up to 80 characters without slashes.' });
      }
      const current = await library();
      const target = current.libraries.find(item => item.name.toLowerCase() === libraryName.trim().toLowerCase());
      if (!target) return res.status(404).json({ error: 'That library is no longer available.' });
      const cleanName = newName.trim();
      if (target.name.toLowerCase() === cleanName.toLowerCase()) {
        return res.status(400).json({ error: 'Choose a different library name.' });
      }
      if (current.libraries.some(item => item.name.toLowerCase() === cleanName.toLowerCase())) {
        return res.status(409).json({ error: 'A library with that name already exists.' });
      }

      const members = current.songs.filter(song => song.tags.includes(target.tag));
      const newTag = libraryTag(cleanName);
      const memberIds = members.map(song => song.id);
      try {
        if (memberIds.length) await addTags(newTag, memberIds);
        await renameAssetFolder(libraryPath(target.name), libraryPath(cleanName));
      } catch (error) {
        if (memberIds.length) {
          try {
            await removeTag(newTag, memberIds);
          } catch (cleanupError) {
            throw new Error(`Could not rename the library: ${error.message}. The new playlist tag could not be fully removed: ${cleanupError.message}`);
          }
        }
        throw error;
      }
      if (members.length) {
        try {
          await removeTag(target.tag, memberIds);
        } catch (error) {
          throw new Error(`Library was renamed to "${cleanName}", but its old playlist tag could not be removed: ${error.message}`);
        }
      }
      return res.json({ ok: true, library: { name: cleanName, tag: newTag } });
    }
    if (action === 'deleteLibrary') {
      if (!isValidLibraryName(name)) {
        return res.status(400).json({ error: 'Enter a valid library name.' });
      }
      const current = await library();
      const target = current.libraries.find(item => item.name.toLowerCase() === name.trim().toLowerCase());
      if (!target) return res.status(404).json({ error: 'That library no longer exists.' });

      const targetFolder = libraryPath(target.name);
      const librarySongs = current.songs.filter(song => song.tags.includes(target.tag));
      const libraryCoverIds = current.libraryCovers
        .filter(image => image.asset_folder === targetFolder || image.asset_folder?.startsWith(targetFolder + '/'))
        .map(image => image.public_id);
      const folderSongs = current.songs.filter(song =>
        song.folder === targetFolder || song.folder.startsWith(targetFolder + '/')
      );
      const allVideoResources = await pages('/resources/search', 'resources', {
        expression: 'resource_type:video',
        with_field: ['tags', 'context']
      });
      const folderVideos = allVideoResources.filter(song =>
        (song.asset_folder ?? song.folder ?? '') === targetFolder ||
        (song.asset_folder ?? song.folder ?? '').startsWith(targetFolder + '/')
      );
      if (librarySongs.length) await removeTag(target.tag, librarySongs.map(song => song.id));
      if (libraryCoverIds.length) await removeResources(libraryCoverIds, 'image');
      const movedIds = new Set();
      for (const song of [...folderSongs, ...folderVideos]) {
        if (movedIds.has(song.id || song.public_id)) continue;
        movedIds.add(song.id || song.public_id);
        await updateAsset(song.id || song.public_id, { asset_folder: libraryRoot });
      }

      const cloudFolders = await cld('/folders/search?max_results=500');
      const nestedFolders = cloudFolders.folders
        .map(folder => folder.path)
        .filter(path => path.startsWith(targetFolder + '/'))
        .sort((a, b) => b.split('/').length - a.split('/').length);
      for (const path of nestedFolders) await deleteEmptyFolder(path);
      await deleteEmptyFolder(targetFolder);
      return res.json({ ok: true, deleted: target.name, keptSongs: librarySongs.length });
    }
    if (action === 'deleteSongs') {
      if (!Array.isArray(ids) || !ids.length || ids.some(songId => typeof songId !== 'string' || !songId)) {
        return res.status(400).json({ error: 'Choose one or more valid songs to delete.' });
      }
      const uniqueIds = [...new Set(ids)];
      const current = await library();
      const availableIds = new Set(current.songs.map(song => song.id));
      if (uniqueIds.some(songId => !availableIds.has(songId))) {
        return res.status(400).json({ error: 'One or more selected songs are no longer available. Refresh and try again.' });
      }
      await removeSongs(uniqueIds);
      return res.json({ ok: true, deleted: uniqueIds.length });
    }
    if (action === 'deleteSong') await removeSongs([id]);
    else if (action === 'deleteFolder' && folder) {
      const { songs, folders } = await library();
      const inside = f => f === folder || f.startsWith(folder + '/');
      const foldersToDelete = folders.filter(inside);
      if (!foldersToDelete.includes(folder)) {
        return res.status(404).json({ error: 'That folder is no longer available. Refresh and try again.' });
      }

      // Remove every resource type from the target folder tree, including assets
      // that are not audio tracks and therefore do not appear in the song list.
      const assets = (await Promise.all(foldersToDelete.map(resourcesInAssetFolder))).flat();
      const assetsByType = new Map();
      for (const asset of assets) {
        if (!asset.public_id || !asset.resource_type) continue;
        const idsForType = assetsByType.get(asset.resource_type) || new Set();
        idsForType.add(asset.public_id);
        assetsByType.set(asset.resource_type, idsForType);
      }
      for (const [resourceType, publicIds] of assetsByType) {
        await removeResources([...publicIds], resourceType);
      }

      // Song artwork is stored in a separate asset folder from its audio file.
      const songIds = songs.filter(song => inside(song.folder)).map(song => song.id);
      if (songIds.length) await removeResources(songIds.map(songCoverPublicId), 'image');

      // Deepest folders first; Cloudinary only deletes empty folders.
      foldersToDelete.sort((a, b) => b.split('/').length - a.split('/').length);
      for (const path of foldersToDelete) await deleteEmptyFolder(path);
    } else return res.status(400).json({ error: 'Unknown action' });
    res.json({ ok: true });
  } catch (e) {
    console.error(`[songs-api] ${req.method} request failed:`, e);
    res.status(500).json({ error: e.message });
  }
}
