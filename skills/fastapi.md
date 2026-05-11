---
name: fastapi
description: FastAPI 测试最佳实践
when_to_use: 项目使用了 FastAPI 框架。帮助你正确使用 TestClient、内存数据库、依赖覆盖。
version: 0.1.0
---

## FastAPI 测试

### TestClient + 内存数据库

```python
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

engine = create_engine("sqlite://")
TestingSessionLocal = sessionmaker(bind=engine)

def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()

app.dependency_overrides[get_db] = override_get_db
client = TestClient(app)
```

### 覆盖场景

- POST/DELETE → 201/204
- 请求体验证错误 → 422
- 未认证 → 401 / 无权限 → 403
- 资源不存在 → 404
