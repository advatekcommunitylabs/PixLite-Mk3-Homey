'use strict';

// A widget can only address an existing PixLite, never an arbitrary network host.
function target(homey, params) {
  if (!/^[a-z0-9_-]{1,80}$/i.test(params.instance)) throw Error(homey.__('errors.invalid_widget_instance'));
  const device = homey.drivers.getDriver('pixlite').getDeviceById(params.device);
  if (!device) throw Error(homey.__('errors.select_a_paired_pixlite_in_widget_settings'));
  return device;
}

module.exports = {
  async state({ homey, params }) {
    return target(homey, params).widgetState();
  },
  async control({ homey, params, body }) {
    const device = target(homey, params);
    await device.widgetControl(body.action, body.value);
    return device.widgetState();
  },
};
