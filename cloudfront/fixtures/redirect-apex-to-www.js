// The function attached to Default (*) in production before 76techs-static-router (owner inspection,
// 2026-12-04). Test reference and rollback target; do not edit.
function handler(event) {
    var request = event.request;
    var host = request.headers.host.value;

    if (host === '76techs.com') {
        var qs = request.querystring && Object.keys(request.querystring).length
            ? '?' + Object.keys(request.querystring).map(function (k) {
                var v = request.querystring[k];
                return encodeURIComponent(k) + '=' + encodeURIComponent(v.value);
            }).join('&')
            : '';

        return {
            statusCode: 301,
            statusDescription: 'Moved Permanently',
            headers: {
                location: { value: 'https://www.76techs.com' + request.uri + qs }
            }
        };
    }

    return request;
}
