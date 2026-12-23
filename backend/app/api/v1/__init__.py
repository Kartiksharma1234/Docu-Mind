from fastapi import APIRouter

from app.api.v1 import ask, auth, documents, insights, phase5, phase6, phase7, workspaces

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(auth.router)
api_router.include_router(workspaces.router)
api_router.include_router(documents.router)
api_router.include_router(ask.router)
api_router.include_router(insights.router)
api_router.include_router(phase5.router)
api_router.include_router(phase6.router)
api_router.include_router(phase7.router)
