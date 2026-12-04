// CloudFront Function (viewer request) for the STATIC behaviour only; never attach it to /api/admin/*.
// Serves the empty application shell for administration navigation. Asset requests are not rewritten.
// A behaviour allows one viewer-request function: if one already exists, merge this into it.
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var isAdmin = uri === '/admin' || uri.indexOf('/admin/') === 0;
  if (isAdmin && uri.substring(uri.lastIndexOf('/') + 1).indexOf('.') === -1) {
    request.uri = '/admin-shell.html';
  }
  return request;
}
