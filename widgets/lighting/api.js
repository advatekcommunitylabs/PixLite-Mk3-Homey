'use strict';

// A widget can only address an existing PixLite, never an arbitrary network host.
function target(homey, params) {
  if (!/^[a-z0-9_-]{1,80}$/i.test(params.instance)) throw Error('Invalid widget instance.');
  const device = homey.drivers.getDriver('pixlite').getDeviceById(params.device);
  if (!device) throw Error('Select a paired PixLite in widget settings.');
  return device;
}

function snapshot(device, instance) {
  return { ...device.widgetState(), list: device.getStoreValue('list_' + instance) !== false };
}

module.exports = {
  async state({ homey, params }) {
    return snapshot(target(homey, params), params.instance);
  },
  async control({ homey, params, body }) {
    const device = target(homey, params);
    if (body.action === 'list' && typeof body.value === 'boolean') {
      await device.setStoreValue('list_' + params.instance, body.value);
    } else {
      await device.widgetControl(body.action, body.value);
    }
    return snapshot(device, params.instance);
  },
};
