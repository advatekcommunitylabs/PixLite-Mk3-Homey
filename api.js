'use strict';

// Only expose the paired Homey ID, display name and mapping to the settings view.
module.exports = {
  async whiteDevices({ homey }) {
    return homey.drivers
      .getDriver('pixlite')
      .getDevices()
      .map((device) => device.whiteSettings())
      .filter(Boolean);
  },
  async mapWhite({ homey, params, body }) {
    const device = homey.drivers.getDriver('pixlite').getDeviceById(params.id);
    if (!device) throw Error('This PixLite is no longer paired.');
    return device.mapWhite(body?.order);
  },
};
