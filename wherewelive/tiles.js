'use strict';
importScripts('data.js');
self.onmessage = async ({data:tile}) => {
  const {url} = tile;
  try {
    const values = await populationTile(tile);
    self.postMessage({url,values},[values.buffer]);
  } catch {
    self.postMessage({url});
  }
};
