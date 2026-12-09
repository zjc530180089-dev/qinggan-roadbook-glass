/* The WGS-84 to GCJ-02 conversion below is adapted from coordtransform.
 * The MIT License (MIT)
 * Copyright (c) 2015 记忆的残骸
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
function createAmapBasemap(leafletMap, element, config, onState) {
  const {PI, sin, cos, sqrt, abs} = Math;
  const radians = PI / 180;
  const ellipsoid = 6378245;
  const eccentricity = 0.006693421622965943;
  const convertedPaths = new WeakMap();

  function projectPoint([lat, lng]) {
    if (lng <= 73.66 || lng >= 135.05 || lat <= 3.86 || lat >= 53.55) return [lat, lng];
    const x = lng - 105;
    const y = lat - 35;
    const root = sqrt(abs(x));
    const common = (20 * sin(6 * x * PI) + 20 * sin(2 * x * PI)) * 2 / 3;
    const latOffset = -100 + 2*x + 3*y + 0.2*y*y + 0.1*x*y + 0.2*root + common
      + (20 * sin(y * PI) + 40 * sin(y * PI / 3)) * 2 / 3
      + (160 * sin(y * PI / 12) + 320 * sin(y * PI / 30)) * 2 / 3;
    const lngOffset = 300 + x + 2*y + 0.1*x*x + 0.1*x*y + 0.1*root + common
      + (20 * sin(x * PI) + 40 * sin(x * PI / 3)) * 2 / 3
      + (150 * sin(x * PI / 12) + 300 * sin(x * PI / 30)) * 2 / 3;
    const latSin = sin(lat * radians);
    const magic = 1 - eccentricity * latSin * latSin;
    const sqrtMagic = sqrt(magic);
    const shiftedLat = lat + latOffset * magic * sqrtMagic / (ellipsoid * (1 - eccentricity) * radians);
    const shiftedLng = lng + lngOffset * sqrtMagic / (ellipsoid * cos(lat * radians) * radians);
    return [shiftedLat, shiftedLng];
  }

  function projectPath(path) {
    if (!convertedPaths.has(path)) convertedPaths.set(path, path.map(projectPoint));
    return convertedPaths.get(path);
  }

  let sdkPromise;
  let sdkMap;
  let sequence = 0;
  let requested = false;
  let timer = 0;
  let theme = 'day';

  function amapStyle() {
    return theme === 'night' ? 'amap://styles/darkblue' : 'amap://styles/fresh';
  }

  function setTheme(next) {
    theme = next === 'night' ? 'night' : 'day';
    sdkMap?.setMapStyle?.(amapStyle());
  }

  function loadSDK() {
    if (sdkPromise) return sdkPromise;
    window._AMapSecurityConfig = {serviceHost: config.serviceHost};
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const url = new URL('https://webapi.amap.com/maps');
      url.search = new URLSearchParams({v:'2.0', key:config.key});
      script.src = url.href;
      script.referrerPolicy = 'strict-origin-when-cross-origin';
      script.onload = () => window.AMap?.Map ? resolve(window.AMap) : reject(new Error('AMap SDK unavailable'));
      script.onerror = () => {
        script.remove();
        reject(new Error('AMap SDK could not load'));
      };
      document.head.append(script);
    }).catch(error => {
      sdkPromise = null;
      throw error;
    });
    return sdkPromise;
  }

  function syncView() {
    if (!sdkMap || !requested) return;
    const {lat, lng} = leafletMap.getCenter();
    sdkMap.setZoomAndCenter(leafletMap.getZoom(), [lng, lat], true);
  }

  function hide() {
    sequence++;
    requested = false;
    clearTimeout(timer);
    leafletMap.off('move zoom resize', syncView);
    sdkMap?.destroy();
    sdkMap = null;
    element.hidden = true;
    onState('idle');
  }

  function fail() {
    hide();
    sdkPromise = window.AMap?.Map ? sdkPromise : null;
    onState('failed');
  }

  async function show() {
    if (!navigator.onLine) {
      fail();
      return;
    }
    if (requested) return;
    requested = true;
    const attempt = ++sequence;
    onState('loading');
    timer = setTimeout(fail, 9000);
    try {
      const AMap = await loadSDK();
      if (attempt !== sequence) return;
      element.hidden = false;
      const {lat, lng} = leafletMap.getCenter();
      sdkMap = new AMap.Map(element, {
        viewMode:'2D', mapStyle:amapStyle(), animateEnable:false,
        zoom:leafletMap.getZoom(), center:[lng, lat], zooms:[3, 18],
        scrollWheel:false, keyboardEnable:false,
      });
      leafletMap.on('move zoom resize', syncView);
      sdkMap.on('complete', () => {
        if (attempt !== sequence) return;
        clearTimeout(timer);
        syncView();
        onState('ready');
      });
    } catch {
      if (attempt === sequence) fail();
    }
  }

  return {show, hide, setTheme, projectPoint, projectPath};
}
