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
    if (!device) throw Error(homey.__('errors.this_pixlite_is_no_longer_paired'));
    return device.mapWhite(body?.order);
  },
};
