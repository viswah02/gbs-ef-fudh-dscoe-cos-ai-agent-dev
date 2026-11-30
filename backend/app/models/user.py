from pydantic import BaseModel, Field


class UserProfile(BaseModel):
    ntid: str
    name: str | None = None
    profile_code: str | None = None
    scope_label: str | None = None
    allowed_markets: list[str] = Field(default_factory=list)
    is_admin: bool = False