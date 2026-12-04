// CloudFront Function, runtime cloudfront-js-2.0, viewer request of the STATIC behaviour: Default (*).
// Replaces redirect-apex-to-www there (same redirect, plus routing) and makes the distribution-wide
// "403 -> /index.html 200" error response unnecessary. Never attach it to /api/admin/*.
// A new public page needs no change here as long as the portfolio prerenders it.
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

    var uri = request.uri;

    // Files (assets, robots.txt, sitemap.xml, ads.txt, ...) and /.well-known are served as asked.
    if (uri.substring(uri.lastIndexOf('/') + 1).indexOf('.') !== -1 || uri.indexOf('/.well-known/') === 0) {
        return request;
    }

    var path = uri.toLowerCase().replace(/\/+$/, '');

    if (path === '') {
        request.uri = '/index.html';
    } else if (path === '/admin' || path.indexOf('/admin/') === 0) {
        request.uri = '/admin-shell.html';
    } else {
        // Clean URLs are real objects uploaded by the deploy; old paginated post links map to the post.
        request.uri = path.replace(/^(\/blog\/[^\/]+)\/page\/[^\/]+$/, '$1');
    }

    return request;
}
