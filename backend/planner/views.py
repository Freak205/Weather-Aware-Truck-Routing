import logging
from functools import wraps

from django.core.exceptions import RequestDataTooBig
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from planner import validation
from planner.errors import ApiError
from planner.services import geocoding, heatmap as heatmap_service, planning

log = logging.getLogger(__name__)


def api_view(view):
    """Return the view's dict as JSON, and errors in the API's error shape."""

    @wraps(view)
    def wrapper(request):
        try:
            return JsonResponse(view(request))
        except ApiError as error:
            detail = {"code": error.code, "message": error.message}
            if error.field:
                detail["field"] = error.field
            return JsonResponse({"error": detail}, status=error.status)
        except RequestDataTooBig:
            return JsonResponse(
                {"error": {"code": "too_large", "message": "The request is too large."}},
                status=400,
            )
        except Exception:
            log.exception("Unhandled error on %s", request.path)
            return JsonResponse(
                {"error": {"code": "internal", "message": "Something went wrong on the server."}},
                status=500,
            )

    return wrapper


@require_GET
@api_view
def geocode(request):
    return {"results": geocoding.search(request.GET.get("q", ""))}


@csrf_exempt  # stateless JSON API: no cookies or sessions to forge
@require_POST
@api_view
def plan(request):
    return planning.plan_trip(**validation.parse_plan(validation.parse_body(request.body)))


@csrf_exempt
@require_POST
@api_view
def heatmap(request):
    return heatmap_service.build(**validation.parse_heatmap(validation.parse_body(request.body)))
