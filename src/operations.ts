// The curated part of the server: which API operations become tools, under
// which name, and what they are allowed to do. Everything else (parameters,
// descriptions, schemas) comes from the OpenAPI spec.

/**
 * - read: no side effects.
 * - write: changes state or hands out a secret.
 * - destructive: a write that loses data or acts on devices in the field.
 *
 * Only a hint for the MCP client, which can ask the user first: every tool is
 * always available. Set by hand, as the HTTP method is not reliable here (a GET
 * refreshes package sources, some POSTs are only queries).
 */
export type Access = 'read' | 'write' | 'destructive';

export interface Operation {
    tool: string;
    access: Access;
    /** Argument that carries the whole body, for bodies that are not plain objects. */
    bodyArg?: string;
    /** Added to the spec's description. */
    note?: string;
}

const op = (access: Access, tool: string, extra: Partial<Operation> = {}): Operation => ({ tool, access, ...extra });

export const OPERATIONS: Record<string, Operation> = {
    'GET /devices': op('read', 'list_devices'),
    'GET /devices/token': op('write', 'get_provisioning_token', {
        note: 'The result is a secret: anyone who has it can add devices to the repository until it expires.',
    }),
    'GET /devices/{deviceUuid}': op('read', 'get_device'),
    'DELETE /devices/{deviceUuid}': op('destructive', 'delete_device'),
    'GET /devices/uptane/{deviceUuid}/assignment': op('read', 'get_device_update_assignment'),
    'GET /devices/uptane/{deviceUuid}/components': op('read', 'get_device_components'),
    'GET /devices/network': op('read', 'list_device_networks'),
    'GET /devices/network/{deviceUuid}': op('read', 'get_device_network'),
    'GET /devices/name/{deviceUuid}': op('read', 'get_device_name'),
    'PUT /devices/name/{deviceUuid}': op('write', 'set_device_name'),
    'GET /devices/notes/{deviceUuid}': op('read', 'get_device_notes'),
    'PUT /devices/notes/{deviceUuid}': op('write', 'set_device_notes', {
        note: 'Replaces the existing notes.',
    }),
    'GET /devices/packages': op('read', 'list_device_packages'),
    'GET /devices/packages/{deviceUuid}': op('read', 'get_device_packages'),
    'PUT /devices/hibernation/{deviceUuid}': op('destructive', 'set_device_hibernation', {
        note: '`status: true` hibernates the device, `false` wakes it up.',
    }),
    'GET /devices/tags/{deviceUuid}': op('read', 'get_device_tags', {
        note: 'Get the tags/attributes of a single device.',
    }),
    'PATCH /devices/tags/{deviceUuid}': op('write', 'update_device_tags', { bodyArg: 'tags' }),

    'GET /fleets': op('read', 'list_fleets'),
    'POST /fleets': op('write', 'create_fleet'),
    'GET /fleets/{fleetId}': op('read', 'get_fleet'),
    'PUT /fleets/{fleetId}': op('write', 'update_fleet'),
    'DELETE /fleets/{fleetId}': op('destructive', 'delete_fleet'),
    'GET /fleets/{fleetId}/devices': op('read', 'list_fleet_devices'),
    'POST /fleets/{fleetId}/devices': op('write', 'add_fleet_devices', { bodyArg: 'deviceUuids' }),
    'DELETE /fleets/{fleetId}/devices': op('destructive', 'remove_fleet_devices', { bodyArg: 'deviceUuids' }),
    'GET /fleets/{fleetId}/hardware-ids': op('read', 'list_fleet_hardware_ids'),

    'GET /packages': op('read', 'list_packages'),
    'GET /packages/{packageId}': op('read', 'get_package'),
    'PATCH /packages/{packageId}': op('write', 'edit_package'),
    'DELETE /packages/{packageId}': op('destructive', 'delete_package'),
    'GET /packages_external/info': op('read', 'list_external_package_sources'),
    'GET /packages_external/refresh/{source_file_name}': op('write', 'refresh_external_package_source'),

    'POST /updates': op('destructive', 'launch_update', {
        note: 'This installs software on real devices. Confirm the packages and the target devices with the user first.',
    }),
    'PATCH /updates/{updateId}': op('destructive', 'cancel_update'),
    'GET /updates/devices/{deviceId}': op('read', 'list_device_updates', {
        note: '`deviceId` is the UUID of the device here, not its device ID.',
    }),

    'GET /lockboxes': op('read', 'list_lockboxes'),
    'GET /lockbox-details': op('read', 'list_lockbox_details'),
    'GET /lockboxes/{lockbox_name}': op('read', 'get_lockbox'),
    'POST /lockboxes/{lockbox_name}': op('destructive', 'set_lockbox', {
        note: 'Overwrites the lockbox if one with this name exists.',
    }),
    'DELETE /lockboxes/{lockbox_name}': op('destructive', 'delete_lockbox'),

    'GET /device-data/metric-names': op('read', 'list_metric_names'),
    'GET /device-data/devices/{deviceUuid}/metrics': op('read', 'get_device_metrics'),
    'GET /device-data/devices/{deviceUuid}/detailed-metrics': op('read', 'get_device_detailed_metrics', {
        note: '`from` is the beginning of the interval and `to` is its end.',
    }),
    'GET /device-data/fleets/{fleetId}/metrics': op('read', 'get_fleet_metrics'),
    'POST /device-data/fleets/{fleetId}/metrics/outliers': op('read', 'get_fleet_metric_outliers'),
    'POST /device-data/fleets/{fleetId}/metrics/report': op('read', 'get_fleet_metrics_report'),

    'GET /remote-access/device/{deviceUuid}': op('read', 'get_remote_access_info'),
    'GET /remote-access/device/{deviceUuid}/sessions': op('read', 'get_remote_access_session'),
    'POST /remote-access/device/{deviceUuid}/sessions': op('write', 'create_remote_access_session', {
        note: 'Opens SSH access to the device for the holders of `publicKeys`.',
    }),
    'DELETE /remote-access/device/{deviceUuid}/sessions': op('destructive', 'delete_remote_access_session'),
    'GET /remote-access/user/sessions': op('read', 'list_remote_access_sessions'),
    'GET /remote-access/user/public-keys': op('read', 'list_public_keys'),
    'POST /remote-access/user/public-keys': op('write', 'add_public_key'),
    'DELETE /remote-access/user/public-keys/{keyId}': op('destructive', 'delete_public_key'),
    'GET /remote-access/user/ip-accept-list': op('read', 'list_accepted_ips'),
    'POST /remote-access/user/ip-accept-list': op('write', 'add_accepted_ip'),
    'DELETE /remote-access/user/ip-accept-list/{ip-address}': op('destructive', 'delete_accepted_ip'),
};

/** Operations left out on purpose, and why. */
export const EXCLUDED: Record<string, string> = {
    'POST /devices': 'returns a zip with the private key of the device, which must not go through the model',
    'POST /packages': 'uploads a file, which this server cannot read from the machine of the user',
    'POST /devices/packages': 'same query as GET /devices/packages, which takes the same filters',
    'GET /packages_external': 'deprecated by the API in favor of GET /packages',
};
