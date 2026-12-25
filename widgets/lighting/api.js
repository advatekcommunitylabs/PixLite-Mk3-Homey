'use strict';

// A widget can only address an existing PixLite, never an arbitrary network host.
function target(homey, params) {
  if (typeof params?.instance !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(params.instance))
    throw Error(homey.__('errors.invalid_widget_instance'));
  const id = params.device;
  // getDeviceById can throw when a saved dashboard refers to a device that was removed.
  const device =
    typeof id === 'string' &&
    homey.drivers.getDriver('pixlite').getDevices().find((item) => item.getId() === id);
  if (!device) throw Error(homey.__('errors.select_a_paired_pixlite_in_widget_settings'));
  return device;
}

module.exports = {
  async state({ homey, params }) {
    return target(homey, params).widgetState();
  },
  async control({ homey, params, body }) {
    const device = target(homey, params);
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string')
      throw Error(homey.__('errors.choose_an_available_show_or_control'));
    await device.widgetControl(body.action, body.value);
    return device.widgetState();
  },
};
