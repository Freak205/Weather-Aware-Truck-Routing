from django.urls import path

from planner import views

urlpatterns = [
    path("geocode", views.geocode),
    path("plan", views.plan),
    path("heatmap", views.heatmap),
]
