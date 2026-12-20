"""Django settings 包。

按环境拆分为 ``base``（公共配置）、``dev``（本地开发）、``prod``（生产）、
``test``（测试）、``e2e``（真实后端 E2E 冒烟）五个模块，通过
``DJANGO_SETTINGS_MODULE`` 选择具体环境。
"""
