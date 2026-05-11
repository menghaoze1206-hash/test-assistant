---
name: sqlalchemy
description: SQLAlchemy ORM 测试最佳实践
when_to_use: 项目使用了 SQLAlchemy ORM。帮助你正确处理 mapper 初始化、关系链、db session mock。
version: 0.1.0
---

## SQLAlchemy ORM 测试

### 核心原则

ORM 模型类有复杂的 mapper 关系链，导入一个会触发全部初始化。**不要直接 import ORM 模型类**。

### 正确的 mock 策略

```python
# ❌ 错误：直接导入 ORM 模型会触发 mapper 初始化
from app.models.order import Order

# ✅ 正确：在模块级别 mock 整个 ORM 类
with patch('app.services.order_service.Order') as MockOrder:
    MockOrder.return_value = MagicMock(id=1, status='pending')
```

### db session 处理

```python
mock_session = MagicMock()
mock_session.query.return_value.filter.return_value.first.return_value = None
mock_session.add.return_value = None
mock_session.commit.return_value = None
```

### 可安全导入的内容

- Pydantic schema（`from app.schemas.order import OrderCreate`）— 纯数据类
- 工具函数和常量

### 判断策略

用 `traceDependency` 查看依赖树：
- 外部包 → mock
- 内部纯模块（config, schemas）→ 直接 import
- 内部 ORM 模型 → mock，不要直接导入
