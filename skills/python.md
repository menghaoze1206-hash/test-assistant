---
name: python
description: Python pytest 通用测试规则
when_to_use: 在 Python 项目中编写测试时，关于 mock 路径、fixture、参数化的一般性建议。
version: 0.1.0
---

## Python pytest 通用规则

### mock 路径

mock 必须指向**被测模块中的引用**，不是原始定义位置：

```python
# ✅ 正确：mock 被测模块中的引用
patch('app.services.x.func')
# ❌ 错误：mock 原始定义（不会生效）
patch('external_lib.func')
```

用 `traceDependency` 查看导入链，确定正确路径。

### fixture 优先

```python
@pytest.fixture
def db_session():
    session = MagicMock()
    yield session
```

### 参数化

```python
@pytest.mark.parametrize("input,expected", [
    (1, 2), (0, 0), (-1, -2)
])
def test_double(input, expected):
    assert double(input) == expected
```

### 临时文件

```python
def test_write(tmp_path):
    f = tmp_path / "test.txt"
    f.write_text("hello")
    assert f.read_text() == "hello"
```

### 环境变量

```python
def test_env(monkeypatch):
    monkeypatch.setenv("DB_URL", "sqlite:///test.db")
```
