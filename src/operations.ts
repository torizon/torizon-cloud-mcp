// The curated part of the server: which API operations become tools, under
// which name, and what they are allowed to do. Everything else (parameters,
// schemas, and the descriptions not rewritten here) comes from the OpenAPI spec.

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
    /** Replaces the spec's summary and description, when they are too long for a tool. Review it after `update-spec`. */
    description?: string;
    /** Added to the description. */
    note?: string;
}

const op = (access: Access, tool: string, extra: Partial<Operation> = {}): Operation => ({ tool, access, ...extra });

export const OPERATIONS: Record<string, Operation> = {
    'GET /devices': op('read', 'list_devices', {
        description: 'List devices, either by `deviceUuid`/`deviceId` or by filters; a device must match all the filters. ' +
            '`tags` cannot be combined with other filters; each is `<tag>=<value>`. ' +
            '`tagRegex` is `<tag>=<regex>`, with the regex matched against the tag value.',
    }),
    'GET /devices/token': op('write', 'get_provisioning_token', {
        description: 'Get a short-lived token that can only be used to provision (add) devices. ' +
            'The result is a secret: anyone who has it can add devices to the repository until it expires.',
    }),
    'GET /devices/{deviceUuid}': op('read', 'get_device', {
        description: 'Get everything known about one device: name, IDs, notes, tags, fleets, installed packages, network information ' +
            '(local IP, MAC, hostname), and when it was provisioned, activated, last updated and last seen.',
    }),
    'DELETE /devices/{deviceUuid}': op('destructive', 'delete_device'),
    'GET /devices/uptane/{deviceUuid}/assignment': op('read', 'get_device_update_assignment', {
        description: 'Get the update currently assigned to a device, if any: what it will be told to install the next time it checks for ' +
            'updates. The device takes no action if it already has the assigned software.',
    }),
    'GET /devices/uptane/{deviceUuid}/components': op('read', 'get_device_components', {
        description: 'List the software components of a device and the image installed on each, if known. Usually there are two: ' +
            'the application (hardware ID `docker-compose`) and the base OS (hardware ID of the module, e.g. `apalis-imx8`). ' +
            'Each can be updated independently.',
    }),
    'GET /devices/network': op('read', 'list_device_networks'),
    'GET /devices/network/{deviceUuid}': op('read', 'get_device_network'),
    'GET /devices/name/{deviceUuid}': op('read', 'get_device_name'),
    'PUT /devices/name/{deviceUuid}': op('write', 'set_device_name'),
    'GET /devices/notes/{deviceUuid}': op('read', 'get_device_notes'),
    'PUT /devices/notes/{deviceUuid}': op('write', 'set_device_notes', {
        note: 'Replaces the existing notes.',
    }),
    'GET /devices/packages': op('read', 'list_device_packages', {
        description: 'List the packages installed on many devices; without `deviceUuid`, on all devices of the repository. ' +
            'Packages are matched to the repository by hash, so the reported ID can differ from the one the device sent when ' +
            'several packages have the same hash. A package without a match is reported as not present in the repository.',
    }),
    'GET /devices/packages/{deviceUuid}': op('read', 'get_device_packages'),
    'PUT /devices/hibernation/{deviceUuid}': op('destructive', 'set_device_hibernation', {
        description: 'Hibernate a device (`status: true`) or wake it up (`false`). A hibernated device cannot check for or receive ' +
            'updates, send metrics or be accessed remotely. The effect on billing depends on the plan.',
    }),
    'GET /devices/tags/{deviceUuid}': op('read', 'get_device_tags', {
        note: 'Get the tags/attributes of a single device.',
    }),
    'PATCH /devices/tags/{deviceUuid}': op('write', 'update_device_tags', { bodyArg: 'tags' }),

    'GET /fleets': op('read', 'list_fleets'),
    'POST /fleets': op('write', 'create_fleet', {
        description: 'Create a fleet. Use `fleetType: static` normally: devices are added by hand. A `dynamic` fleet adds the devices that ' +
            'match its `expression`, a language that is not fully documented: the user should contact Toradex support to use it.',
    }),
    'GET /fleets/{fleetId}': op('read', 'get_fleet'),
    'PUT /fleets/{fleetId}': op('write', 'update_fleet'),
    'DELETE /fleets/{fleetId}': op('destructive', 'delete_fleet'),
    'GET /fleets/{fleetId}/devices': op('read', 'list_fleet_devices'),
    'POST /fleets/{fleetId}/devices': op('write', 'add_fleet_devices', { bodyArg: 'deviceUuids' }),
    'DELETE /fleets/{fleetId}/devices': op('destructive', 'remove_fleet_devices', { bodyArg: 'deviceUuids' }),
    'GET /fleets/{fleetId}/hardware-ids': op('read', 'list_fleet_hardware_ids'),

    'GET /packages': op('read', 'list_packages', {
        description: 'List the packages of the repository: the user\'s own and those published by Toradex. `name` and `version` match ' +
            'exactly, `nameContains` a part of the name. A package ID is `<name>-<version>`. `packageSource` is the metadata ' +
            'source, e.g. `targets.json` for the user\'s own packages or the file of an external source.',
    }),
    'GET /packages/{packageId}': op('read', 'get_package'),
    'PATCH /packages/{packageId}': op('write', 'edit_package', {
        description: 'Edit the metadata of a package: custom metadata (`proprietaryMeta`), comment, external download `uri` and compatible ' +
            '`hardwareIds`. The name, version and contents cannot be changed: that takes uploading a new version.',
    }),
    'DELETE /packages/{packageId}': op('destructive', 'delete_package'),
    'GET /packages_external/info': op('read', 'list_external_package_sources', {
        description: 'List the external package sources the repository trusts, such as the ones Toradex publishes TorizonCore OS images ' +
            'and bootloaders in.',
    }),
    'GET /packages_external/refresh/{source_file_name}': op('write', 'refresh_external_package_source', {
        description: 'Fetch the latest package list of an external source, e.g. `tdx-nightly` for the TorizonCore nightly builds. ' +
            'Sources expire on a date set by their publisher, and devices do not install packages from an expired source.',
    }),

    'POST /updates': op('destructive', 'launch_update', {
        description: 'Install packages on up to 50 devices. This changes real devices: confirm the packages and the target devices with ' +
            'the user first. Several packages are installed as one synchronous update. `custom` maps a package ID to its own ' +
            'download `uri` or `metadata`. `fleets` is deprecated: prefer `devices`.',
    }),
    'PATCH /updates/{updateId}': op('destructive', 'cancel_update'),
    'GET /updates/devices/{deviceId}': op('read', 'list_device_updates', {
        note: '`deviceId` is the UUID of the device here, not its device ID.',
    }),

    'GET /lockboxes': op('read', 'list_lockboxes'),
    'GET /lockbox-details': op('read', 'list_lockbox_details'),
    'GET /lockboxes/{lockbox_name}': op('read', 'get_lockbox'),
    'POST /lockboxes/{lockbox_name}': op('destructive', 'set_lockbox', {
        description: 'Create a lockbox: the set of packages that devices may install in a secure offline update. Overwrites the lockbox if ' +
            'one with this name exists; an empty `packageIds` revokes it. It is not tied to devices or fleets. ' +
            '`custom` can add metadata to a package, but its `uri` is ignored offline.',
    }),
    'DELETE /lockboxes/{lockbox_name}': op('destructive', 'delete_lockbox'),

    'GET /device-data/metric-names': op('read', 'list_metric_names', {
        description: 'List the names of the metrics available in the repository: the TorizonCore defaults and the user\'s custom ones. ' +
            'With `from` and `to`, only the metrics devices reported in that interval.',
    }),
    'GET /device-data/devices/{deviceUuid}/metrics': op('read', 'get_device_metrics', {
        description: 'Get metrics of one device over time, as the average of each time bucket. `resolution` is the number of buckets ' +
            'the interval is split into (default 200, maximum 2000): 24 over one day gives one value per hour. ' +
            'Use list_metric_names for the valid names.',
    }),
    'GET /device-data/devices/{deviceUuid}/detailed-metrics': op('read', 'get_device_detailed_metrics', {
        description: 'Get detailed metrics of one device between `from` and `to`. One of `raw_datapoints` (number of data points to ' +
            'return) or `total_buckets` (number of time buckets) is required.',
    }),
    'GET /device-data/fleets/{fleetId}/metrics': op('read', 'get_fleet_metrics', {
        description: 'Get metrics of a fleet over time. Each metric gives four series: `-count` (devices that reported), `-avg` (over ' +
            'those devices only), `-max` and `-min`. `resolution` is the number of time buckets the interval is split into ' +
            '(default 200, maximum 2000): 24 over one day gives one per hour. Use list_metric_names for the valid names.',
    }),
    'POST /device-data/fleets/{fleetId}/metrics/outliers': op('read', 'get_fleet_metric_outliers', {
        description: 'Find the outliers of a fleet for up to 5 `metrics` between `from` and `to`. `aggregation` selects those above ' +
            '(`Max`, the default) or below (`Min`) the average. `limit` is at most 10.',
    }),
    'POST /device-data/fleets/{fleetId}/metrics/report': op('read', 'get_fleet_metrics_report', {
        description: 'Get a report with the data points of a fleet\'s metrics between `from` and `to`. One of `datapointCount` (total ' +
            'number of data points) or `totalBuckets` (total number of time buckets) is required.',
    }),

    'GET /remote-access/device/{deviceUuid}': op('read', 'get_remote_access_info'),
    'GET /remote-access/device/{deviceUuid}/sessions': op('read', 'get_remote_access_session'),
    'POST /remote-access/device/{deviceUuid}/sessions': op('write', 'create_remote_access_session', {
        description: 'Open SSH access to a device for the holders of `publicKeys`, until the session expires. The keys must already be ' +
            'registered: see list_public_keys and add_public_key.',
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
