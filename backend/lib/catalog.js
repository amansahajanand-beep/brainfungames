// Dimensions / metrics / operators exposed by the AdSense Management API v2 (reports.generate)
const SCOPE_DIMENSION = process.env.SCOPE_DIMENSION || 'OWNED_SITE_DOMAIN_NAME';

const d = (id, label, group, demo = false) => ({ id, label, group, demo });
const DIMENSIONS = [
  d('DATE', 'Date', 'Time', true), d('WEEK', 'Week', 'Time', true), d('MONTH', 'Month', 'Time', true),
  d('OWNED_SITE_DOMAIN_NAME', 'Site', 'Site', true), d('OWNED_SITE_ID', 'Site ID', 'Site'),
  d('DOMAIN_NAME', 'Domain', 'Site'), d('DOMAIN_CODE', 'Domain code', 'Site'),
  d('PAGE_URL', 'Page URL', 'Site'),
  d('URL_CHANNEL_NAME', 'URL channel', 'Channels'), d('URL_CHANNEL_ID', 'URL channel ID', 'Channels'),
  d('CUSTOM_CHANNEL_NAME', 'Custom channel', 'Channels', true), d('CUSTOM_CHANNEL_ID', 'Custom channel ID', 'Channels'),
  d('AD_UNIT_NAME', 'Ad unit', 'Ads', true), d('AD_UNIT_ID', 'Ad unit ID', 'Ads'),
  d('AD_UNIT_SIZE_NAME', 'Ad unit size', 'Ads'), d('AD_UNIT_SIZE_CODE', 'Ad unit size code', 'Ads'),
  d('AD_PLACEMENT_NAME', 'Ad placement', 'Ads'), d('AD_PLACEMENT_CODE', 'Ad placement code', 'Ads'),
  d('AD_FORMAT_NAME', 'Ad format', 'Ads', true), d('AD_FORMAT_CODE', 'Ad format code', 'Ads'),
  d('REQUESTED_AD_TYPE_NAME', 'Requested ad type', 'Ads'), d('REQUESTED_AD_TYPE_CODE', 'Requested ad type code', 'Ads'),
  d('SERVED_AD_TYPE_NAME', 'Served ad type', 'Ads'), d('SERVED_AD_TYPE_CODE', 'Served ad type code', 'Ads'),
  d('CREATIVE_SIZE_NAME', 'Creative size', 'Ads'), d('CREATIVE_SIZE_CODE', 'Creative size code', 'Ads'),
  d('PRODUCT_NAME', 'Product', 'Ads', true), d('PRODUCT_CODE', 'Product code', 'Ads'),
  d('BID_TYPE_NAME', 'Bid type', 'Demand'), d('BID_TYPE_CODE', 'Bid type code', 'Demand'),
  d('BUYER_NETWORK_NAME', 'Buyer network', 'Demand'), d('BUYER_NETWORK_ID', 'Buyer network ID', 'Demand'),
  d('TARGETING_TYPE_NAME', 'Targeting type', 'Demand'), d('TARGETING_TYPE_CODE', 'Targeting type code', 'Demand'),
  d('COUNTRY_NAME', 'Country', 'Audience', true), d('COUNTRY_CODE', 'Country code', 'Audience'),
  d('PLATFORM_TYPE_NAME', 'Platform (device)', 'Audience', true), d('PLATFORM_TYPE_CODE', 'Platform code', 'Audience'),
  d('CONTENT_PLATFORM_NAME', 'Content platform', 'Audience'), d('CONTENT_PLATFORM_CODE', 'Content platform code', 'Audience'),
  d('ACCOUNT_NAME', 'Account', 'Account'), d('AD_CLIENT_ID', 'Ad client', 'Account'),
];

const m = (id, label, format, demo = false) => ({ id, label, format, demo });
const METRICS = [
  m('ESTIMATED_EARNINGS', 'Estimated earnings', 'currency', true),
  m('PAGE_VIEWS', 'Page views', 'int', true), m('PAGE_VIEWS_RPM', 'Page RPM', 'currency', true),
  m('IMPRESSIONS', 'Impressions', 'int', true), m('IMPRESSIONS_RPM', 'Impression RPM', 'currency', true),
  m('CLICKS', 'Clicks', 'int', true), m('IMPRESSIONS_CTR', 'Impression CTR', 'percent', true),
  m('COST_PER_CLICK', 'Cost per click', 'currency', true),
  m('AD_REQUESTS', 'Ad requests', 'int', true), m('AD_REQUESTS_COVERAGE', 'Ad request coverage', 'percent', true),
  m('AD_REQUESTS_CTR', 'Ad request CTR', 'percent'), m('AD_REQUESTS_RPM', 'Ad request RPM', 'currency'),
  m('AD_REQUESTS_SPAM_RATIO', 'Ad request spam ratio', 'percent'),
  m('MATCHED_AD_REQUESTS', 'Matched ad requests', 'int'), m('MATCHED_AD_REQUESTS_CTR', 'Matched request CTR', 'percent'),
  m('MATCHED_AD_REQUESTS_RPM', 'Matched request RPM', 'currency'),
  m('INDIVIDUAL_AD_IMPRESSIONS', 'Individual ad impressions', 'int'),
  m('INDIVIDUAL_AD_IMPRESSIONS_CTR', 'Individual ad CTR', 'percent'),
  m('INDIVIDUAL_AD_IMPRESSIONS_RPM', 'Individual ad RPM', 'currency'),
  m('ACTIVE_VIEW_MEASURABILITY', 'Active View measurable', 'percent'),
  m('ACTIVE_VIEW_VIEWABILITY', 'Active View viewable', 'percent'),
  m('ACTIVE_VIEW_TIME', 'Active View time (ms)', 'int'),
  m('TOTAL_IMPRESSIONS', 'Total impressions', 'int'),
];

// Dimension filter operators supported by the API ("DIM<op>value")
const OPERATORS = [
  { id: 'EQUALS', label: 'equals', api: '==' },
  { id: 'NOT_EQUALS', label: 'does not equal', api: '!=' },
  { id: 'CONTAINS', label: 'contains', api: '=@' },
  { id: 'NOT_CONTAINS', label: 'does not contain', api: '!@' },
  { id: 'REGEX', label: 'matches regex', api: '=~' },
  { id: 'NOT_REGEX', label: 'does not match regex', api: '!~' },
];
// Metric ("having") filters, applied by this server after the report is generated
const METRIC_OPERATORS = ['GT', 'GTE', 'LT', 'LTE', 'EQ'];

const dimById = Object.fromEntries(DIMENSIONS.map((x) => [x.id, x]));
const metById = Object.fromEntries(METRICS.map((x) => [x.id, x]));
const opById = Object.fromEntries(OPERATORS.map((x) => [x.id, x]));

module.exports = { SCOPE_DIMENSION, DIMENSIONS, METRICS, OPERATORS, METRIC_OPERATORS, dimById, metById, opById };
