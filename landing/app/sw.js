/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-611d2886'], (function (workbox) { 'use strict';

  self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
      self.skipWaiting();
    }
  });

  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "index.html",
    "revision": "c7e0fb624ad7aa90784d7e2dd4cdc55c"
  }, {
    "url": "icon-maskable-512.png",
    "revision": "961bbff372e7e46ebc0e022bb8205595"
  }, {
    "url": "icon-maskable-192.png",
    "revision": "a9eb8252b5f647b378ea0b452bc72410"
  }, {
    "url": "icon-512x512.png",
    "revision": "655fd3e25e738135585ee5f83ad05a78"
  }, {
    "url": "icon-192x192.png",
    "revision": "542dcfc9757b32ddfbd90a51c7a36982"
  }, {
    "url": "favicon.svg",
    "revision": "8d754ccb4eec605831822d058f6e5616"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "b63474384d0290c2d7989f1870f430ab"
  }, {
    "url": "assets/index-DeEg3qc2.js",
    "revision": null
  }, {
    "url": "assets/index-CAYSrdK8.css",
    "revision": null
  }, {
    "url": "assets/index-Bwf0d0I8.js",
    "revision": null
  }, {
    "url": "assets/index-BwM6l6fH.js",
    "revision": null
  }, {
    "url": "./icon-192x192.png",
    "revision": "542dcfc9757b32ddfbd90a51c7a36982"
  }, {
    "url": "./icon-512x512.png",
    "revision": "655fd3e25e738135585ee5f83ad05a78"
  }, {
    "url": "./icon-maskable-192.png",
    "revision": "a9eb8252b5f647b378ea0b452bc72410"
  }, {
    "url": "./icon-maskable-512.png",
    "revision": "961bbff372e7e46ebc0e022bb8205595"
  }, {
    "url": "manifest.webmanifest",
    "revision": "dfae656ac41606b16393d68fb00db502"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html")));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.StaleWhileRevalidate({
    "cacheName": "google-fonts-stylesheets",
    plugins: [new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-webfonts",
    plugins: [new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    }), new workbox.ExpirationPlugin({
      maxEntries: 60,
      maxAgeSeconds: 31536000
    })]
  }), 'GET');

}));
