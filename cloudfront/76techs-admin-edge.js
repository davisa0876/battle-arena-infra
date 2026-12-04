// CloudFront Function, runtime cloudfront-js-2.0, viewer request of the /api/admin/* behaviour only.
// Needed because the Free plan allows managed origin request policies only: with
// AllViewerExceptHostHeader every viewer header and cookie would otherwise reach the API.
// It does not hold any secret; X-Origin-Verify is added by the origin's custom header.
function handler(event) {
    var request = event.request;
    var headers = request.headers;

    if (headers.host.value === '76techs.com') {
        var qs = request.querystring && Object.keys(request.querystring).length
            ? '?' + Object.keys(request.querystring).map(function (k) {
                var v = request.querystring[k];
                return encodeURIComponent(k) + '=' + encodeURIComponent(v.value);
            }).join('&')
            : '';

        // 308 keeps the method and body of an API call.
        return {
            statusCode: 308,
            statusDescription: 'Permanent Redirect',
            headers: { location: { value: 'https://www.76techs.com' + request.uri + qs } }
        };
    }

    // Whatever the client claimed is dropped; the API reads the address only from this header.
    delete headers['x-admin-viewer-ip'];
    delete headers['x-origin-verify'];
    delete headers.authorization;
    headers['x-admin-viewer-ip'] = { value: event.viewer.ip };

    // Player and analytics cookies stay at the edge.
    var session = request.cookies.ba_admin_session;
    request.cookies = session ? { ba_admin_session: session } : {};

    return request;
}
